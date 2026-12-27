// 인식 결과 저장 (ADD-6)에서 쓰는 순수 함수. DB를 부르지 않는다.
// 확인 화면(ADD-5)이 보낸 값을 검사하고, 저장 DB 함수(save_recognition)에 넘길 값을 만든다.

import { calcExpiryDate, isStorageType, type StorageType } from "@/lib/expiry"
import { isUnit, isValidDate, MAX_QUANTITY, toStoredAmount } from "@/lib/manual-entry"
import type { RecognitionItem, RecognitionResult } from "@/lib/recognition-result"
import type { DictionaryIngredient } from "@/lib/recognition-transform"
import type { Unit } from "@/lib/units"
import type { ExistingMatch, MergeChoice } from "@/lib/batch-merge"

/** 확인 화면이 보내는 재료 하나. 사용자가 확정한 값이다 */
export type SaveItemInput = {
  /** AI 원본 items 안의 순서. 사용자가 새로 추가한 재료면 null */
  ai_index: number | null
  ingredient_id: number
  quantity: number
  /** 단위 목록(UNITS) 안의 값 (결정 로그 L1-12). kg·L는 서버가 g·ml로 바꾼다 */
  unit: Unit
  storage_type: StorageType
  purchased_at: string | null
  expires_at: string | null
  expires_source: "package" | "estimated" | "user" | null
}

/** 저장 요청 본문: { recognition_id, items, choices } */
export type SaveRequest = {
  recognition_id: number
  items: SaveItemInput[]
  /**
   * "이미 있는 재료" 창에서 고른 것 (lib/batch-merge.ts). 처음 누를 때는 없다(null).
   * 서버가 물을 재료를 찾아 needs_choice로 돌려주면, 화면이 창으로 묻고 고른 것을 붙여 다시 보낸다
   */
  choices: MergeChoice[] | null
}

/** 저장 서버(api/recognitions/save)가 화면에 돌려주는 값 */
export type SaveResponse =
  | {
      ok: true
      /** saved: 방금 저장함. already_saved: 같은 인식 기록이 이미 저장돼 있어 다시 저장하지 않음 */
      status: "saved" | "already_saved"
      /** 방금 냉장고에 넣은 재료 수. already_saved면 없다 */
      inventory_count?: number
    }
  | {
      ok: true
      /** 아직 저장하지 않음. 냉장고에 이미 있는 재료가 있어서 "이미 있는 재료" 창으로 물어야 한다 */
      status: "needs_choice"
      matches: ExistingMatch[]
    }
  | {
      ok: false
      reason: "not_logged_in" | "bad_request" | "not_found" | "error"
    }

/** save_recognition의 p_items 한 줄: AI가 준 음식 품목 그대로 + 사전 번호 */
export type RecognitionItemRow = {
  ai_index: number
  raw_name: string
  ingredient_id: number | null
  quantity: number | null
  unit: string | null
  package_amount: number | null
  amount_unit: "g" | "ml" | null
  price: number | null
  expires_at: string | null
  needs_review: boolean
  confidence: number | null
}

/** save_recognition의 p_inventory 한 줄 */
export type InventoryRow = {
  /** 양을 더할 냉장고 묶음 번호. 사용자가 [기존 재료에 더하기]를 고른 재료만 있다 */
  merge_into?: number
  /** 그 묶음의 소비기한으로 창에 보여 준 값. DB 함수가 지금 값과 다르면 저장하지 않는다 (merge_into가 있을 때만) */
  merge_expires_at?: string | null
  ai_index: number | null
  ingredient_id: number
  quantity: number
  unit: string
  storage_type: StorageType
  purchased_at: string | null
  expires_at: string | null
  expires_source: "package" | "estimated" | "user" | null
}

/** 한 번에 저장할 수 있는 재료 수. 영수증 한 장으로 충분하고, 잘못된 요청이 너무 크지 않게 막는다 */
export const MAX_SAVE_ITEMS = 100

const MIN_DATE = "2000-01-01"
const MAX_DATE = "2099-12-31"

/**
 * 저장할 수 있는 날짜인지: YYYY-MM-DD로 실제 있는 날짜이고 2000~2099년 안.
 * 9999년처럼 잘못 친 값을 막는다. 확인 화면(ADD-5)도 이 함수로 검사해서 화면과 서버의 기준을 맞춘다.
 */
export function isStorableDate(value: string): boolean {
  return isValidDate(value) && value >= MIN_DATE && value <= MAX_DATE
}

/** 저장할 수 있는 산 날인지: 저장할 수 있는 날짜이고 오늘(한국 기준)보다 늦지 않다 */
export function isStorablePurchaseDate(value: string, today: string): boolean {
  return isStorableDate(value) && value <= today
}
const EXPIRES_SOURCES = ["package", "estimated", "user"] as const

/**
 * 저장 요청 본문을 검사한다. 맞지 않으면 null.
 * 화면이 먼저 검사하지만(미등록·수량 빈 품목은 저장을 막는다, 결정 로그 L1-10) 서버에서 다시 본다.
 */
export function parseSaveRequest(body: unknown, today: string): SaveRequest | null {
  if (typeof body !== "object" || body === null) return null
  const { recognition_id, items, choices } = body as Record<string, unknown>
  if (!isPositiveInt(recognition_id)) return null
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_SAVE_ITEMS) return null

  const parsed: SaveItemInput[] = []
  const usedAiIndexes = new Set<number>()
  for (const raw of items) {
    const item = parseItem(raw, today)
    if (!item) return null
    if (item.ai_index !== null) {
      // AI 품목 하나는 냉장고 재료 하나에만 연결한다
      if (usedAiIndexes.has(item.ai_index)) return null
      usedAiIndexes.add(item.ai_index)
    }
    parsed.push(item)
  }
  const parsedChoices = parseChoices(choices, parsed.length)
  if (parsedChoices === undefined) return null
  return { recognition_id, items: parsed, choices: parsedChoices }
}

/**
 * 없으면 null, 맞으면 그 값, 틀리면 undefined. 재료 순서는 items 안이고 한 번씩만 온다.
 * 더하기(merge_into가 묶음 번호)면 창에 보여 준 묶음의 소비기한(batch_expires_at, 모르면 null)이 꼭 있어야 한다
 */
function parseChoices(value: unknown, itemCount: number): MergeChoice[] | null | undefined {
  if (value === undefined || value === null) return null
  if (!Array.isArray(value) || value.length > itemCount) return undefined
  const seen = new Set<number>()
  const parsed: MergeChoice[] = []
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) return undefined
    const { index, merge_into, batch_expires_at } = raw as Record<string, unknown>
    if (!Number.isInteger(index) || (index as number) < 0 || (index as number) >= itemCount) return undefined
    if (seen.has(index as number)) return undefined
    if (merge_into !== null && !isPositiveInt(merge_into)) return undefined
    if (merge_into !== null && !("batch_expires_at" in (raw as object))) return undefined
    if (batch_expires_at !== undefined && batch_expires_at !== null && !(typeof batch_expires_at === "string" && isValidDate(batch_expires_at))) {
      return undefined
    }
    seen.add(index as number)
    parsed.push({
      index: index as number,
      merge_into: merge_into as number | null,
      batch_expires_at: merge_into === null ? null : (batch_expires_at as string | null),
    })
  }
  return parsed
}

function parseItem(value: unknown, today: string): SaveItemInput | null {
  if (typeof value !== "object" || value === null) return null
  const v = value as Record<string, unknown>

  const aiIndex = v.ai_index
  if (aiIndex !== null && !(Number.isInteger(aiIndex) && (aiIndex as number) >= 0)) return null
  if (!isPositiveInt(v.ingredient_id)) return null

  const quantity = v.quantity
  if (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity <= 0 || quantity > MAX_QUANTITY) {
    return null
  }
  if (typeof v.unit !== "string" || !isUnit(v.unit)) return null
  if (typeof v.storage_type !== "string" || !isStorageType(v.storage_type)) return null

  const purchasedAt = optionalDate(v.purchased_at)
  if (purchasedAt === undefined || (purchasedAt !== null && !isStorablePurchaseDate(purchasedAt, today))) return null
  const expiresAt = optionalDate(v.expires_at)
  if (expiresAt === undefined) return null

  const source = v.expires_source
  if (source !== null && !(EXPIRES_SOURCES as readonly unknown[]).includes(source)) return null
  // 소비기한이 있으면 출처도 있어야 하고, 없으면 출처도 없어야 한다 (inventory의 check 조건과 같다)
  if ((expiresAt === null) !== (source === null)) return null

  return {
    ai_index: aiIndex as number | null,
    ingredient_id: v.ingredient_id,
    quantity,
    unit: v.unit,
    storage_type: v.storage_type,
    purchased_at: purchasedAt,
    expires_at: expiresAt,
    expires_source: source as SaveItemInput["expires_source"],
  }
}

/**
 * save_recognition의 p_items. AI가 준 음식 품목 전부를 AI가 준 값 그대로 넣는다 (ADD-6 Issue).
 * 사전 번호는 AI가 주지 않으므로 분석 요청(ADD-4)과 같은 방법으로 찾은 값(ingredientIdByAiIndex)을 넣는다.
 */
export function buildRecognitionItemRows(
  result: RecognitionResult,
  ingredientIdByAiIndex: ReadonlyMap<number, number | null>,
): RecognitionItemRow[] {
  const rows: RecognitionItemRow[] = []
  result.items.forEach((item, aiIndex) => {
    if (!item.is_food) return
    rows.push({
      ai_index: aiIndex,
      raw_name: item.raw_name,
      ingredient_id: ingredientIdByAiIndex.get(aiIndex) ?? null,
      quantity: item.quantity,
      unit: item.unit,
      package_amount: item.package_amount,
      amount_unit: item.amount_unit,
      price: item.price,
      expires_at: item.expires_at,
      needs_review: item.needs_review,
      confidence: item.confidence,
    })
  })
  return rows
}

export type InventoryBuildResult = { ok: true; rows: InventoryRow[] } | { ok: false; reason: string }

/**
 * save_recognition의 p_inventory. 화면이 확정한 값을 쓰되, 아래는 서버가 다시 맞춘다.
 * - ai_index는 AI 음식 품목을 가리켜야 한다
 * - 재료는 사전에 있어야 한다
 * - 수량과 단위는 냉장고에 넣을 모양으로 바꾼다 (toInventoryQuantity). 바꾼 수량이 0 이하면 거절한다
 * - "추정" 소비기한은 화면 값이 아니라 사전에서 다시 계산한다 (ADD-2와 같다)
 * - "포장지" 소비기한은 그 AI 품목의 포장지 날짜와 같아야 한다
 */
export function buildInventoryRows(
  items: readonly SaveItemInput[],
  result: RecognitionResult,
  /** AI 품목 순서 → 분석 요청과 같은 방법으로 찾은 사전 번호 (미등록이면 null) */
  ingredientIdByAiIndex: ReadonlyMap<number, number | null>,
  ingredients: ReadonlyMap<number, DictionaryIngredient>,
  today: string,
): InventoryBuildResult {
  const rows: InventoryRow[] = []
  for (const item of items) {
    const aiItem = item.ai_index === null ? undefined : result.items[item.ai_index]
    if (item.ai_index !== null && (!aiItem || !aiItem.is_food)) {
      return { ok: false, reason: `ai_index ${item.ai_index}가 음식 품목이 아님` }
    }
    const ingredient = ingredients.get(item.ingredient_id)
    if (!ingredient) return { ok: false, reason: `사전에 없는 재료 ${item.ingredient_id}` }

    let expiresAt = item.expires_at
    let expiresSource = item.expires_source
    if (expiresSource === "estimated") {
      expiresAt = calcExpiryDate(item.purchased_at ?? today, item.storage_type, ingredient)
      if (expiresAt === null) expiresSource = null
    } else if (expiresSource === "package" && aiItem?.expires_at !== expiresAt) {
      return { ok: false, reason: "포장지 소비기한이 AI 결과와 다름" }
    }

    const aiIngredientId = item.ai_index === null ? undefined : ingredientIdByAiIndex.get(item.ai_index)
    const amount = toInventoryQuantity(item, aiItem, aiIngredientId)
    // 0.0000001kg → 0g처럼 바꾼 뒤 0이 되는 값은 "0보다 커야 함" 검사를 피해 가므로 막는다 (manual-entry.ts와 같다)
    if (!Number.isFinite(amount.quantity) || amount.quantity <= 0) {
      return { ok: false, reason: "바꾼 수량이 0 이하" }
    }
    rows.push({
      ai_index: item.ai_index,
      ingredient_id: item.ingredient_id,
      quantity: amount.quantity,
      unit: amount.unit,
      storage_type: item.storage_type,
      purchased_at: item.purchased_at,
      expires_at: expiresAt,
      expires_source: expiresSource,
    })
  }
  return { ok: true, rows }
}

// 양을 재는 단위. 이 단위로 넣은 수량에는 포장 용량을 곱하지 않는다.
// g·ml은 이미 바뀐 값이고(분석 요청이 "서울우유 2팩"을 2000ml로 넘긴다), kg·L는 g·ml로만 바꾸고, 큰술·작은술·컵은 그대로 둔다.
// 그 밖의 단위(개, 팩, 봉, 단, 모 등)는 개수를 세는 단위라 포장 용량을 곱한다.
const MEASURE_UNITS: ReadonlySet<Unit> = new Set<Unit>(["g", "ml", "kg", "L", "큰술", "작은술", "컵"])

/**
 * 냉장고에 넣을 수량과 단위 (설계 문서 6-2: 포장 용량을 알면 g이나 ml로).
 * - AI 품목에 포장 용량이 있고, 사용자가 세는 단위(팩, 봉 등)로 넣었으면 수량 × 포장 용량.
 *   "풀무원 부침두부 300g"을 2팩으로 넣으면 600g이다
 * - 단, 사용자가 AI가 찾은 재료를 다른 재료로 바꿨으면 포장 용량을 쓰지 않는다. 다른 상품일 수 있어서다.
 *   미등록 품목(AI 사전 번호 null)에서 재료를 고른 경우는 같은 상품이라 포장 용량을 쓴다
 * - 나머지는 kg → g, L → ml만 바꾼다 (toStoredAmount)
 */
export function toInventoryQuantity(
  item: Pick<SaveItemInput, "quantity" | "unit" | "ingredient_id">,
  aiItem: Pick<RecognitionItem, "package_amount" | "amount_unit"> | undefined,
  /** 그 AI 품목에서 찾은 사전 번호. 미등록이면 null, 사용자가 추가한 재료면 undefined */
  aiIngredientId: number | null | undefined,
): { quantity: number; unit: string } {
  const packageAmount = aiItem?.package_amount ?? null
  const amountUnit = aiItem?.amount_unit ?? null
  const sameProduct = aiIngredientId === null || aiIngredientId === item.ingredient_id
  if (packageAmount !== null && amountUnit !== null && sameProduct && !MEASURE_UNITS.has(item.unit)) {
    // 1.1 × 1000 = 1100.0000000000002 같은 소수 오차를 없앤다 (toStoredAmount와 같다)
    return { quantity: Math.round(item.quantity * packageAmount * 1000) / 1000, unit: amountUnit }
  }
  return toStoredAmount(item.quantity, item.unit)
}

function isPositiveInt(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0
}

/** null이면 null, 범위 안의 YYYY-MM-DD면 그 값, 틀리면 undefined */
function optionalDate(value: unknown): string | null | undefined {
  if (value === null) return null
  if (typeof value !== "string" || !isStorableDate(value)) return undefined
  return value
}
