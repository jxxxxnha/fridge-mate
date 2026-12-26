// 인식 결과 확인 화면(ADD-5)의 상태를 다루는 순수 함수. DB를 부르지 않는다.
// 분석 결과(RecognizedItem)를 화면이 고칠 수 있는 품목(ReviewDraft)으로 바꾸고, 저장해도 되는지 본다.

import {
  calcExpiryDate,
  getDaysLeft,
  getTodayKST,
  isStorageType,
  type ShelfLife,
  type StorageType,
} from "@/lib/expiry"
import { isUnit, MAX_QUANTITY } from "@/lib/manual-entry"
import {
  isStorableDate,
  isStorablePurchaseDate,
  toInventoryQuantity,
  type SaveItemInput,
} from "@/lib/recognition-save"
import type { RecognizedItem } from "@/lib/recognition-transform"
import { initialUnit, suggestedUnits } from "@/lib/suggested-units"
import type { Unit, UnitWeight } from "@/lib/units"

/** 확인 화면의 제목. 서버(page.tsx)와 화면(review-form.tsx)이 같이 쓴다 */
export const REVIEW_TITLE = "인식 결과 확인"

export const STORAGE_TYPE_LABELS: Record<StorageType, string> = {
  fridge: "냉장",
  freezer: "냉동",
  room: "실온",
}

/** 확인 화면이 들고 있는 품목 하나 */
export type ReviewDraft = {
  /** 화면 목록의 key. AI 품목이면 "ai-순서", 사용자가 추가한 재료면 "new-번호" */
  key: string
  /** AI 원본 items 안의 순서. 사용자가 추가한 재료면 null */
  ai_index: number | null
  /** 영수증·포장지 글자 그대로. 사용자가 추가한 재료면 null */
  raw_name: string | null
  ingredient_id: number | null
  /** 사전의 표준 이름. 재료를 고르지 않았으면 null */
  name: string | null
  /** AI가 "확인 필요"로 표시함. 사용자가 고쳐도 표시는 남기지 않고 화면이 다시 판단한다 (reviewIssues) */
  needs_review: boolean
  quantity: number | null
  unit: string | null
  storage_type: StorageType | null
  purchased_at: string
  expires_at: string | null
  expires_source: "package" | "estimated" | "user" | null
  /** 아래 셋은 화면에서 고치지 않는다. 포장 단위로 넣은 수량이 몇 g·ml로 저장될지 미리 보여 줄 때 쓴다 */
  package_amount: number | null
  amount_unit: "g" | "ml" | null
  /** AI 품목에서 처음 찾은 사전 번호. 사용자가 다른 재료로 바꿨는지 볼 때 쓴다 (미등록이면 null) */
  ai_ingredient_id: number | null
}

/** 화면에 넘기는 사전 행 */
export type ReviewIngredient = ShelfLife & {
  id: number
  name: string
  default_unit: string
  storage_type: string
  /** 이 재료의 환산표. 먼저 보여 줄 단위와 통·포기의 어림 무게에 쓴다 */
  ingredient_unit_conversions: readonly UnitWeight[]
}

export function fromRecognized(items: readonly RecognizedItem[]): ReviewDraft[] {
  return items.map((item) => ({
    key: `ai-${item.ai_index}`,
    ai_index: item.ai_index,
    raw_name: item.raw_name,
    ingredient_id: item.ingredient_id,
    name: item.name,
    needs_review: item.needs_review,
    quantity: item.quantity,
    unit: item.unit,
    storage_type: item.storage_type,
    purchased_at: item.purchased_at,
    expires_at: item.expires_at,
    expires_source: item.expires_source,
    package_amount: item.package_amount,
    amount_unit: item.amount_unit,
    ai_ingredient_id: item.ingredient_id,
  }))
}

/** [재료 추가]로 만드는 빈 품목. 재료를 고르면 selectIngredient로 기본값을 채운다 */
export function blankDraft(seq: number, purchasedAt: string): ReviewDraft {
  return {
    key: `new-${seq}`,
    ai_index: null,
    raw_name: null,
    ingredient_id: null,
    name: null,
    needs_review: false,
    quantity: null,
    unit: null,
    storage_type: null,
    purchased_at: purchasedAt,
    expires_at: null,
    expires_source: null,
    package_amount: null,
    amount_unit: null,
    ai_ingredient_id: null,
  }
}

/** 소비기한 기본값 (산 날 + 그 위치의 기본 일수). 기본값이 없으면 날짜·출처 모두 null */
function estimate(
  purchasedAt: string,
  storageType: StorageType,
  shelfLife: ShelfLife,
): Pick<ReviewDraft, "expires_at" | "expires_source"> {
  const date = calcExpiryDate(purchasedAt, storageType, shelfLife)
  return date === null ? { expires_at: null, expires_source: null } : { expires_at: date, expires_source: "estimated" }
}

// 포장지 날짜와 사용자가 넣은 날짜는 정확한 날짜라 기본값으로 덮어쓰지 않는다 (설계 문서 6-3, 결정 로그 L1-3)
function keepsExpiry(draft: ReviewDraft): boolean {
  return draft.expires_source === "package" || draft.expires_source === "user"
}

const unitsWithWeight = (ingredient: ReviewIngredient) =>
  ingredient.ingredient_unit_conversions.map((row) => row.unit)

/**
 * 재료를 고르거나 바꿀 때. 사전의 권장 보관 위치를 넣고, 정확한 날짜가 아니면 소비기한을 다시 계산한다.
 * 단위가 비었거나 단위 목록 밖이면 이 재료에 맞는 단위(initialUnit)를 넣는다. 수량은 사용자가 넣은 값을 둔다.
 * 사용자가 추가한 재료의 단위가 앞에서 고른 재료(previous)를 따라 채운 값이고 새 재료에 흔하지 않으면 다시 채운다
 * (양배추를 당근으로 바꾸면 통 → 개). 사용자가 따로 고른 단위와 AI가 읽은 단위는 그대로 둔다.
 */
export function selectIngredient(
  draft: ReviewDraft,
  ingredient: ReviewIngredient,
  previous?: ReviewIngredient,
): ReviewDraft {
  const storageType = isStorageType(ingredient.storage_type) ? ingredient.storage_type : "fridge"
  const conversionUnits = unitsWithWeight(ingredient)
  const filledFromPrevious =
    draft.ai_index === null &&
    previous !== undefined &&
    draft.unit === initialUnit(previous.default_unit, unitsWithWeight(previous))
  const keepsUnit =
    draft.unit !== null &&
    isUnit(draft.unit) &&
    (!filledFromPrevious || suggestedUnits(ingredient.default_unit, conversionUnits).includes(draft.unit))
  const unit = keepsUnit ? draft.unit : initialUnit(ingredient.default_unit, conversionUnits)
  return {
    ...draft,
    ingredient_id: ingredient.id,
    name: ingredient.name,
    unit,
    storage_type: storageType,
    ...(keepsExpiry(draft) ? {} : estimate(draft.purchased_at, storageType, ingredient)),
  }
}

/**
 * 보관 위치를 바꿀 때. 출처가 "추정"인 소비기한만 새 위치 기준으로 다시 계산한다 (설계 문서 6-3).
 * 날짜를 모르던 품목(출처 없음)도 새 위치의 기본값이 있으면 채운다.
 */
export function changeStorage(
  draft: ReviewDraft,
  storageType: StorageType,
  ingredient: ShelfLife | undefined,
): ReviewDraft {
  const next = { ...draft, storage_type: storageType }
  if (keepsExpiry(draft) || !ingredient) return next
  return { ...next, ...estimate(draft.purchased_at, storageType, ingredient) }
}

/**
 * 소비기한 칸을 고칠 때. 날짜를 넣으면 출처가 "직접 입력"이 되어 "추정" 표시가 없어진다.
 * 칸을 비우면 기본값(추정)으로 돌아간다 (직접 입력 화면과 같다).
 */
export function changeExpiry(
  draft: ReviewDraft,
  date: string,
  ingredient: ShelfLife | undefined,
): ReviewDraft {
  if (date !== "") return { ...draft, expires_at: date, expires_source: "user" }
  if (!ingredient || draft.storage_type === null) return { ...draft, expires_at: null, expires_source: null }
  return { ...draft, ...estimate(draft.purchased_at, draft.storage_type, ingredient) }
}

// 수량은 숫자만 받는다 ("2", "0.5"). Number()는 "1e3", "0x10"도 숫자로 읽어서 먼저 모양을 거른다 (직접 입력과 같다)
const QUANTITY_PATTERN = /^\d+(\.\d+)?$/

/** 수량 칸 글자 → 숫자. 틀리면 이유 */
export function parseQuantityInput(text: string): { ok: true; value: number } | { ok: false; error: string } {
  const trimmed = text.trim()
  if (trimmed === "") return { ok: false, error: "수량 없음" }
  if (!QUANTITY_PATTERN.test(trimmed)) return { ok: false, error: "숫자가 아님" }
  const value = Number(trimmed)
  if (value <= 0) return { ok: false, error: "0보다 커야 함" }
  if (value > MAX_QUANTITY) return { ok: false, error: `${MAX_QUANTITY} 이하여야 함` }
  return { ok: true, value }
}

/**
 * 소비기한 칸이 저장할 수 있는 날짜인지 (비우면 기본값으로 채우므로 괜찮다).
 * 저장 서버와 같은 함수(isStorableDate)라서 2000~2099년 밖이면 화면에서도 막는다.
 */
export function isExpiryInputValid(text: string): boolean {
  return text === "" || isStorableDate(text)
}

/** 산 날 칸이 저장할 수 있는 날짜인지. 저장 서버와 같은 기준: 2000~2099년 안이고 오늘보다 늦지 않다 */
export function isPurchaseInputValid(text: string, today: string): boolean {
  return isStorablePurchaseDate(text, today)
}

/**
 * 산 날을 고칠 때 (영수증 구매일을 잘못 읽었을 때 등).
 * 정확한 날짜(포장지·직접 입력)가 아니면 소비기한을 새 산 날 기준으로 다시 계산한다.
 */
export function changePurchase(
  draft: ReviewDraft,
  date: string,
  ingredient: ShelfLife | undefined,
): ReviewDraft {
  const next = { ...draft, purchased_at: date }
  if (keepsExpiry(draft) || !ingredient || draft.storage_type === null) return next
  return { ...next, ...estimate(date, draft.storage_type, ingredient) }
}

/**
 * 냉장고에 실제로 저장될 수량과 단위. 저장 서버와 같은 함수(toInventoryQuantity)로 계산한다.
 * kg·L는 g·ml로, 포장 단위는 포장 용량을 곱한다. 계산에 필요한 값이 비었으면 null.
 */
export function storedAmount(
  draft: Pick<ReviewDraft, "package_amount" | "amount_unit" | "ai_index" | "ai_ingredient_id">,
  quantity: number,
  unit: Unit,
  ingredientId: number,
): { quantity: number; unit: string } {
  const aiItem =
    draft.ai_index === null ? undefined : { package_amount: draft.package_amount, amount_unit: draft.amount_unit }
  return toInventoryQuantity(
    { quantity, unit, ingredient_id: ingredientId },
    aiItem,
    draft.ai_index === null ? undefined : draft.ai_ingredient_id,
  )
}

/** 바꾼 뒤의 수량을 저장할 수 있는지. 0.0000001kg → 0g처럼 0이 되면 저장 서버가 거절한다 */
export function isStorableAmount(amount: { quantity: number }): boolean {
  return Number.isFinite(amount.quantity) && amount.quantity > 0
}

/**
 * 포장 단위로 넣은 수량이 실제로 몇 g·ml로 저장될지. 저장 서버와 같은 함수(toInventoryQuantity)로 계산한다.
 * "풀무원 부침두부 300g"을 2팩으로 넣으면 "600g". 포장 용량을 쓰지 않는 경우는 null.
 */
export function packagePreview(
  draft: Pick<ReviewDraft, "package_amount" | "amount_unit" | "ai_index" | "ai_ingredient_id">,
  quantity: number,
  unit: Unit,
  ingredientId: number,
): string | null {
  if (draft.ai_index === null || draft.package_amount === null || draft.amount_unit === null) return null
  const stored = storedAmount(draft, quantity, unit, ingredientId)
  if (stored.unit === unit) return null
  return `${formatReviewQuantity(stored.quantity)}${stored.unit}`
}

/** 저장 전에 고쳐야 하는 첫 품목의 순서. 없으면 -1 */
export function firstBlockingIndex(drafts: readonly ReviewDraft[], today: string = getTodayKST()): number {
  return drafts.findIndex((draft) => hasBlockingIssue(draft, today))
}

/** 저장 요청(api/recognitions/save)에 넣을 값. 먼저 firstBlockingIndex로 막을 품목이 없는지 확인한다 */
export function toSaveItems(drafts: readonly ReviewDraft[], today: string = getTodayKST()): SaveItemInput[] {
  return drafts.map((draft) => {
    if (hasBlockingIssue(draft, today)) throw new Error(`저장할 수 없는 품목: ${draft.key}`)
    return {
      ai_index: draft.ai_index,
      ingredient_id: draft.ingredient_id as number,
      quantity: draft.quantity as number,
      unit: draft.unit as Unit,
      storage_type: draft.storage_type as StorageType,
      purchased_at: draft.purchased_at,
      expires_at: draft.expires_at,
      expires_source: draft.expires_source,
    }
  })
}

/**
 * 저장하기 전에 사용자가 꼭 고쳐야 하는 것 (결정 로그 L1-10, L1-12).
 * - unmatched: 사전 재료를 고르지 않음 ("사전에 없는 재료")
 * - noQuantity: 수량이 비어 있음 (inventory.quantity는 비울 수 없다)
 * - badUnit: 단위가 비었거나 단위 목록(UNITS)에 없음
 * - noStorage: 보관 위치가 없음 (미등록 품목은 재료를 고를 때 채워진다)
 * - badPurchase: 산 날이 저장할 수 없는 날짜 (AI가 구매일을 오늘보다 늦게 읽음 등)
 * - badExpiry: 소비기한이 저장할 수 없는 날짜 (2000~2099년 밖)
 * - badAmount: 바꾼 뒤의 수량이 0 이하 (0.0000001kg → 0g)
 * 아래 셋은 저장 서버(parseSaveRequest, buildInventoryRows)와 같은 함수로 본다. 화면에서 통과한 값이 저장에서 거절되지 않게 하기 위해서다.
 */
export type ReviewIssues = {
  unmatched: boolean
  noQuantity: boolean
  badUnit: boolean
  noStorage: boolean
  badPurchase: boolean
  badExpiry: boolean
  badAmount: boolean
}

/** today: 한국 기준 오늘 (getTodayKST). 산 날이 오늘보다 늦은지 볼 때 쓴다 */
export function reviewIssues(draft: ReviewDraft, today: string = getTodayKST()): ReviewIssues {
  const badUnit = draft.unit === null || !isUnit(draft.unit)
  const amount =
    draft.quantity !== null && !badUnit && draft.ingredient_id !== null
      ? storedAmount(draft, draft.quantity, draft.unit as Unit, draft.ingredient_id)
      : null
  return {
    unmatched: draft.ingredient_id === null,
    noQuantity: draft.quantity === null,
    badUnit,
    noStorage: draft.storage_type === null,
    badPurchase: !isStorablePurchaseDate(draft.purchased_at, today),
    badExpiry: draft.expires_at !== null && !isStorableDate(draft.expires_at),
    badAmount: amount !== null && !isStorableAmount(amount),
  }
}

export function hasBlockingIssue(draft: ReviewDraft, today: string = getTodayKST()): boolean {
  return Object.values(reviewIssues(draft, today)).some(Boolean)
}

/**
 * "확인 필요" 묶음에 둘 까닭 (시안 07-2): 무엇을 봐야 하는지와 지금 값. 확인할 것이 없으면 null이고 "바로 넣을 재료"에 둔다.
 * AI가 "확인 필요"로 준 품목과, 저장 전에 고쳐야 하는 품목(reviewIssues)이 여기에 든다.
 * 여러 가지가 틀렸으면 먼저 고칠 것 하나만 쓴다. 나머지는 편집 시트가 칸마다 보여 준다.
 */
export function reviewReason(draft: ReviewDraft, today: string = getTodayKST()): string | null {
  const issues = reviewIssues(draft, today)
  const amount = draft.quantity === null ? null : `${formatReviewQuantity(draft.quantity)}${draft.unit ?? ""}`
  if (issues.unmatched) return "사전에 없는 재료"
  if (issues.noQuantity) return "수량 확인 필요"
  if (issues.badAmount) return `수량 확인 필요 · ${amount}`
  if (issues.badUnit) return `단위 확인 필요 · ${amount}`
  if (issues.noStorage) return "보관 위치 확인 필요"
  if (issues.badPurchase) return `산 날 확인 필요 · ${formatReviewDate(draft.purchased_at, today)}`
  if (issues.badExpiry && draft.expires_at !== null) {
    return `소비기한 확인 필요 · ${formatReviewDate(draft.expires_at, today)}`
  }
  return draft.needs_review ? `확인 필요 · ${amount}` : null
}

const DATE_PARTS = /^(\d{4})-(\d{2})-(\d{2})$/
/** 오늘에서 이보다 멀면 "3월 1일"이 어느 해인지 헷갈린다 (가까운 해로 읽힌다) */
const CLEAR_DAYS = 180

/**
 * 확인 화면의 날짜 표시: "12월 18일" (시안 07-2). 오늘에서 반년 넘게 떨어진 날짜는 연도를 붙인다.
 * AI가 연도를 잘못 읽은 날짜("2025년 12월 15일")를 알아볼 수 있게 하기 위해서다.
 */
export function formatReviewDate(date: string, today: string = getTodayKST()): string {
  const parts = DATE_PARTS.exec(date)
  if (!parts) return date
  const monthDay = `${Number(parts[2])}월 ${Number(parts[3])}일`
  // 저장할 수 없는 날짜(2000~2099년 밖, 없는 날짜)는 getDaysLeft가 오류를 낼 수 있어서 먼저 거른다. 연도를 붙여 보여 준다
  const isClear = isStorableDate(date) && Math.abs(getDaysLeft(date, today)) <= CLEAR_DAYS
  return isClear ? monthDay : `${Number(parts[1])}년 ${monthDay}`
}

/**
 * 인식 기록을 만든 시각(recognitions.created_at, timestamptz) → 한국 날짜 YYYY-MM-DD.
 * "2026-12-12T15:30:00+00:00"은 한국 시간 12월 13일 0시 30분이라 "2026-12-13"이다.
 * 읽을 수 없는 값이면 null.
 */
export function recognitionDateKST(createdAt: string): string | null {
  const date = new Date(createdAt)
  return Number.isNaN(date.getTime()) ? null : getTodayKST(date)
}

/**
 * 확인 화면의 수량 표시. 저장될 수량을 그대로 보여 준다.
 * 공통 formatQuantity(소수 둘째 자리 반올림)를 쓰면 0.004g이 "0"으로 보여서 따로 둔다.
 * - 소수 끝의 0은 붙이지 않는다: 2000, 1.125, 0.004
 * - 1100.0000000000002 같은 계산 오차는 유효숫자 12자리로 정리한다
 * - 아주 작은 값도 지수(1e-7) 대신 소수로 쓴다
 * 수량 값 자체는 바꾸지 않는다.
 */
export function formatReviewQuantity(quantity: number): string {
  return Number(quantity.toPrecision(12)).toLocaleString("en-US", {
    useGrouping: false,
    maximumFractionDigits: 20,
  })
}
