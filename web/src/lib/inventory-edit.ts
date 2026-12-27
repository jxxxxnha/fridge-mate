// 재료 수정(FRIDGE-2)의 규칙. DB를 부르지 않는 순수 함수만 둔다.
// 상세 화면(미리 보기·저장 전 검사)과 저장 서버 코드가 같이 쓴다. 서버는 화면이 보낸 날짜를 믿지 않고 이 함수로 다시 계산한다.

import { calcExpiryDate, getTodayKST, isStorageType, type ShelfLife, type StorageType } from "@/lib/expiry"
import { isUnit, MAX_QUANTITY, toStoredAmount } from "@/lib/manual-entry"
import { isStorableDate } from "@/lib/recognition-save"
import { SOURCE_TYPE_LABELS } from "@/lib/source-type"
import type { Unit, UnitWeight } from "@/lib/units"

export type ExpiresSource = "package" | "estimated" | "user"

/** 소비기한 출처 표시 (설계 문서 6-3) */
export const EXPIRES_SOURCE_LABELS: Record<ExpiresSource, string> = {
  package: "포장지",
  estimated: "추정",
  user: "직접 입력",
}

/** 등록 경로 표시 (설계 문서 6-3) */
export const INVENTORY_SOURCE_LABELS: Record<string, string> = {
  ...SOURCE_TYPE_LABELS,
  manual: "직접 입력",
}

export function isExpiresSource(value: unknown): value is ExpiresSource {
  return value === "package" || value === "estimated" || value === "user"
}

/** 지금 DB에 있는 행 중 수정 규칙에 필요한 칸 */
export type InventoryEditCurrent = {
  storage_type: StorageType
  purchased_at: string | null
  /** 냉장고에 넣은 시각 (timestamptz). 산 날이 비었을 때 다시 계산의 기준일로 쓴다 */
  created_at: string
  expires_at: string | null
  expires_source: ExpiresSource | null
}

/** 화면에서 받은 값 (모두 글자) */
export type InventoryEditInput = {
  /** 수량. 비우면 null로 저장한다 (있는데 얼마나 있는지 모름) */
  quantity: string
  unit: string
  storageType: string
  /**
   * 소비기한 칸을 사용자가 건드렸을 때만 그 글자. 건드리지 않았으면 null.
   * 비운 칸("")은 "기본값으로 다시 계산"이다 (직접 입력·확인 화면과 같다).
   */
  expiresAt: string | null
}

export type InventoryEditField = "quantity" | "unit" | "storageType" | "expiresAt"
export type InventoryEditErrors = Partial<Record<InventoryEditField, string>>

/** inventory에 고쳐 넣을 칸 */
export type InventoryUpdate = {
  quantity: number | null
  unit: string
  storage_type: StorageType
  expires_at: string | null
  expires_source: ExpiresSource | null
}

export type InventoryEditResult =
  | {
      ok: true
      update: InventoryUpdate
      /** 보관 위치를 바꿨지만 포장지·직접 입력 날짜라 소비기한을 그대로 둔 경우. 화면이 "소비기한 유지"를 알린다 */
      expiryKept: boolean
    }
  | { ok: false; errors: InventoryEditErrors }

/** 수량 0 이하를 막을 때의 이유. 화면은 이 이유일 때 다 먹음 처리를 안내한다 */
export const QUANTITY_NOT_POSITIVE = "0보다 커야 함"

// 수량은 숫자만 받는다. Number()는 "1e3", "0x10"도 숫자로 읽어서 먼저 모양을 거른다.
// 앞의 "-"는 모양에서 받아 두고 "0보다 커야 함"으로 알려 준다 (직접 입력과 같다).
// 수량 칸은 숫자와 소수점을 받으므로 ".5"(0.5)와 "1."(1)도 숫자로 받는다
const QUANTITY_PATTERN = /^-?(\d+\.?\d*|\.\d+)$/

/**
 * 수량 칸에 친 글자에서 숫자와 첫 소수점만 남긴다. "-3" → "3", "1.2.3" → "1.23", "2개" → "2"
 * 숫자가 하나도 없는 글자("조금")는 그대로 둔다. 지우면 칸이 비어서, 막히지 않고 "얼마나 있는지 모름"으로 저장된다.
 */
export function toQuantityText(value: string): string {
  const kept = value.replace(/[^\d.]/g, "")
  if (kept === "") return value
  const dot = kept.indexOf(".")
  return dot < 0 ? kept : kept.slice(0, dot + 1) + kept.slice(dot + 1).replace(/\./g, "")
}

// 같은 묶음 안에서 단위를 바꿀 때 곱할 수. 저장은 늘 g·ml로 하므로 kg·L만 1000이다
const SAME_GROUP_FACTOR: Record<string, { group: string; factor: number }> = {
  g: { group: "g", factor: 1 },
  kg: { group: "g", factor: 1000 },
  ml: { group: "ml", factor: 1 },
  L: { group: "ml", factor: 1000 },
}

/** 한 단위가 g이나 ml로 얼마인지. 고정 단위가 아니면 그 재료의 환산표에서 찾는다 */
function baseFactor(unit: string, weights: readonly UnitWeight[]): { group: string; factor: number } | null {
  if (unit in SAME_GROUP_FACTOR) return SAME_GROUP_FACTOR[unit]
  const match = weights.find((row) => row.unit === unit)
  return match && Number.isFinite(match.amount) && match.amount > 0
    ? { group: match.base_unit, factor: match.amount }
    : null
}

/**
 * 단위 버튼을 바꿀 때 수량 칸에 넣을 글자. g으로 바꿀 수 있는 단위끼리면 양이 그대로가 되게 숫자를 바꾼다.
 * 2000g에서 [kg]을 누르면 "2"가 된다. 숫자만 두면 2000kg(2,000,000g)으로 저장된다.
 * weights는 이 재료의 환산표다. 1통이 2500g인 양배추 1통에서 [g]을 누르면 "2500"이 된다.
 * 바꿀 수 없는 단위(환산값이 없는 팩 등)이거나 칸이 숫자가 아니면 글자를 그대로 둔다.
 */
export function convertQuantityText(
  text: string,
  from: string,
  to: string,
  weights: readonly UnitWeight[] = [],
): string {
  const source = baseFactor(from, weights)
  const target = baseFactor(to, weights)
  if (!source || !target || source.group !== target.group || source.factor === target.factor) return text
  const trimmed = text.trim()
  if (!QUANTITY_PATTERN.test(trimmed)) return text
  // 저장할 때 g·ml은 소수 셋째 자리까지라서, 더 큰 단위로 바꿀 때는 여섯째 자리까지 남긴다 (0.5g → 0.0005kg).
  // 1.1 × 1000 = 1100.0000000000002 같은 소수 오차도 반올림으로 없앤다
  const value = (Number(trimmed) * source.factor) / target.factor
  const rounded = Math.round(value * 1e6) / 1e6
  return String(rounded)
}

/**
 * 상세에서 단위를 바꿀 때 수량 칸의 글자와, 다음에 바꿀 때 기준이 될 값(typed)을 같이 돌려준다.
 * typed는 사용자가 마지막으로 친 수량과 그때의 단위다. 늘 여기서 계산해야 g → 통 → g으로 오갈 때 반올림한 만큼 양이 달라지지 않는다.
 * 친 단위가 환산되지 않으면(팩) 숫자를 그대로 두므로, 그때는 새 단위가 기준이 된다. 2팩 → 2통 → 5000g이다.
 * 새 단위로 환산되지 않으면 칸에 보이던 숫자(shown)를 둔다. 2000g → 2kg → 2팩이다.
 */
export function changeQuantityUnit(
  shown: string,
  typed: { quantity: string; unit: string },
  to: string,
  weights: readonly UnitWeight[],
): { quantity: string; typed: { quantity: string; unit: string } } {
  const source = baseFactor(typed.unit, weights)
  if (!source) return { quantity: shown, typed: { quantity: shown, unit: to } }
  if (baseFactor(to, weights)?.group !== source.group) return { quantity: shown, typed }
  return { quantity: convertQuantityText(typed.quantity, typed.unit, to, weights), typed }
}

/**
 * 소비기한을 다시 계산할 때 기준이 되는 산 날.
 * 산 날이 비었으면 냉장고에 넣은 날(한국 날짜)을 쓴다. 오늘을 쓰면 고칠 때마다 추정 날짜가 하루씩 밀린다.
 */
export function baseDateOf(current: Pick<InventoryEditCurrent, "purchased_at" | "created_at">): string {
  if (current.purchased_at) return current.purchased_at
  const created = new Date(current.created_at)
  return Number.isNaN(created.getTime()) ? getTodayKST() : getTodayKST(created)
}

function estimate(
  baseDate: string,
  storageType: StorageType,
  shelfLife: ShelfLife,
): Pick<InventoryUpdate, "expires_at" | "expires_source"> {
  const date = calcExpiryDate(baseDate, storageType, shelfLife)
  return date === null ? { expires_at: null, expires_source: null } : { expires_at: date, expires_source: "estimated" }
}

/**
 * 소비기한 칸에 보여 줄 값과 출처. 화면이 그릴 때마다 부른다.
 * 저장할 때와 같은 규칙(resolveExpiry)이라, 화면에 보인 날짜가 그대로 저장된다.
 */
export function resolveExpiry(
  current: InventoryEditCurrent,
  storageType: StorageType,
  expiresAt: string | null,
  shelfLife: ShelfLife,
): Pick<InventoryUpdate, "expires_at" | "expires_source"> & { expiryKept: boolean } {
  // 사용자가 날짜를 넣었으면 그 날짜, 출처는 직접 입력
  if (expiresAt !== null && expiresAt !== "") {
    return { expires_at: expiresAt, expires_source: "user", expiryKept: false }
  }
  // 칸을 비웠으면 새 위치의 기본값으로 다시 계산한다
  if (expiresAt === "") return { ...estimate(baseDateOf(current), storageType, shelfLife), expiryKept: false }

  // 날짜를 건드리지 않았고 위치도 그대로면 지금 값을 둔다
  if (storageType === current.storage_type) {
    return { expires_at: current.expires_at, expires_source: current.expires_source, expiryKept: false }
  }
  // 위치를 바꿨을 때: 포장지·직접 입력 날짜는 정확한 날짜라 그대로 둔다 (설계 문서 6-3)
  if (current.expires_source === "package" || current.expires_source === "user") {
    return { expires_at: current.expires_at, expires_source: current.expires_source, expiryKept: true }
  }
  // 추정이거나 날짜를 몰랐으면 새 위치의 기본값으로 다시 계산한다.
  // 새 위치에 기본값이 없으면(달걀 냉동 등) "소비기한 미등록"이 된다 (확인 화면과 같다)
  return { ...estimate(baseDateOf(current), storageType, shelfLife), expiryKept: false }
}

/**
 * 입력을 검사하고 inventory에 고쳐 넣을 값으로 바꾼다.
 * shelfLife는 이 재료의 사전 행이다. 서버에서는 DB에서 다시 읽은 행을 넘긴다.
 * 단위는 단위 목록(UNITS) 안이면 받는다. 마트마다 파는 단위가 달라서 재료별로 막지 않는다.
 */
export function buildInventoryUpdate(
  current: InventoryEditCurrent,
  input: InventoryEditInput,
  shelfLife: ShelfLife,
): InventoryEditResult {
  const errors: InventoryEditErrors = {}

  const quantityText = input.quantity.trim()
  const quantity = quantityText === "" ? null : Number(quantityText)
  if (quantity === null) {
    // 비운 칸은 "얼마나 있는지 모름"이다. 막지 않고 null로 저장한다
  } else if (!QUANTITY_PATTERN.test(quantityText)) errors.quantity = "숫자가 아님"
  else if (quantity <= 0) errors.quantity = QUANTITY_NOT_POSITIVE
  else if (quantity > MAX_QUANTITY) errors.quantity = `${MAX_QUANTITY} 이하여야 함`

  if (!isUnit(input.unit)) errors.unit = "단위 목록에 없음"
  if (!isStorageType(input.storageType)) errors.storageType = "보관 위치 오류"

  const expiresAt = input.expiresAt === null ? null : input.expiresAt.trim()
  if (expiresAt !== null && expiresAt !== "") {
    if (!isStorableDate(expiresAt)) errors.expiresAt = "날짜 오류"
    else if (current.purchased_at && expiresAt < current.purchased_at) errors.expiresAt = "산 날보다 빠름"
  }

  // kg은 g으로, L는 ml로 바꿔서 저장한다 (설계 문서 6-2)
  const stored = errors.quantity || errors.unit ? null : toStoredAmount(quantity, input.unit as Unit)
  // 0.0000004kg처럼 바꾼 뒤 0이 되는 값은 "0보다 커야 함"을 피해 가므로 막는다
  if (stored && stored.quantity !== null && stored.quantity <= 0) errors.quantity = "너무 작음"

  if (!stored || Object.keys(errors).length > 0) return { ok: false, errors }

  const storageType = input.storageType as StorageType
  const { expiryKept, ...expiry } = resolveExpiry(current, storageType, expiresAt, shelfLife)

  return {
    ok: true,
    update: { quantity: stored.quantity, unit: stored.unit, storage_type: storageType, ...expiry },
    expiryKept,
  }
}
