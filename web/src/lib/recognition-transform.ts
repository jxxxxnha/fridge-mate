// AI 인식 결과를 확인 화면(ADD-5)이 쓸 모양으로 바꾼다 (ADD-4). DB를 부르지 않는 순수 함수만 둔다.
// 분석 요청 서버(api/recognitions/analyze)가 AI 원본을 recognitions에 저장한 뒤 이 함수로 바꿔서 화면에 넘긴다.
// AI 원본은 화면에 넘기지 않는다 (설계 문서 4장 영수증 등록 흐름 7~8번).

import { calcExpiryDate, isStorageType, type ShelfLife, type StorageType } from "@/lib/expiry"
import { isUnit, toStoredAmount } from "@/lib/manual-entry"
import type { RecognitionItem, RecognitionResult } from "@/lib/recognition-result"
import type { SourceType } from "@/lib/source-type"

/** 사전에서 필요한 칸. ingredients 행을 그대로 넘겨도 된다 */
export type DictionaryIngredient = ShelfLife & {
  id: number
  name: string
  storage_type: string
}

export type DictionaryAlias = {
  ingredient_id: number
  alias: string
}

/** 확인 화면에 보여 줄 품목 하나. "음식 아님" 품목은 들어오지 않는다 */
export type RecognizedItem = {
  /** AI 원본 items 안에서의 순서 (0부터). 저장(ADD-6)에서 AI 원본과 짝을 맞출 때 쓴다 */
  ai_index: number
  /** 영수증, 포장지, 주문내역에 적힌 글자 그대로. 화면에서 이름 아래 작게 보여 준다 */
  raw_name: string
  /** 사전 번호. 미등록이면 null */
  ingredient_id: number | null
  /** 사전의 표준 이름. 미등록이면 null (화면은 raw_name을 보여 준다) */
  name: string | null
  /** 사전에서 찾지 못함. 화면에 "사전에 없는 재료"로 보여 주고 재료를 고르게 한다 */
  unmatched: boolean
  /** 값이 불확실하거나 비어 있음. 화면에서 강조한다 */
  needs_review: boolean
  /** 냉장고에 넣을 수량. 모르면 null (확인 화면에서 채운다) */
  quantity: number | null
  unit: string | null
  /** 사전의 권장 보관 위치. 미등록이면 null */
  storage_type: StorageType | null
  /** 산 날. 영수증 구매일이나 주문한 날, 없으면 오늘 */
  purchased_at: string
  expires_at: string | null
  /** 포장지 package, 추정 estimated. 날짜를 모르면 null */
  expires_source: "package" | "estimated" | null
  /** 아래 셋은 화면에서 고치지 않고 저장(ADD-6)에만 쓴다 */
  price: number | null
  package_amount: number | null
  amount_unit: "g" | "ml" | null
}

/** 분석 요청 서버가 화면에 돌려주는 성공 응답 */
export type AnalyzeSuccess = {
  ok: true
  recognition_id: number
  source_type: SourceType
  /** 영수증의 가게 이름, 주문내역의 쇼핑앱 이름. 사진이면 null */
  store_name: string | null
  purchased_at: string | null
  items: RecognizedItem[]
  /** "음식 아님"으로 뺀 품목 수. 화면 맨 아래에 개수만 보여 준다 */
  non_food_count: number
  /** LLM이 실패해서 규칙으로 만든 예비 결과인지. 확인 화면의 [다시 시도]가 또 실패했는지 볼 때 쓴다 (#282) */
  fallback: boolean
}

/**
 * 분석 실패 종류. 실패 화면(ADD-7)이 종류별로 다른 안내를 보여 준다.
 * - unreachable: AI 서버가 응답하지 않거나 50초 안에 답이 없음
 * - error: AI 서버 오류, 양식 위반, 저장 실패 등
 * - no_food: 음식 품목이 하나도 없음 (인식 기록은 저장돼 있다)
 * 아래 셋은 화면 코드가 잘못 불렀을 때다: not_logged_in, bad_request, forbidden
 */
export type AnalyzeFailureReason =
  | "unreachable"
  | "error"
  | "no_food"
  | "not_logged_in"
  | "bad_request"
  | "forbidden"
  // 사진 보관에 동의하지 않음 (PRIV-2). 화면은 동의 화면으로 보낸다
  | "consent_required"
  // 오늘(한국 날짜) 분석 횟수를 다 씀 (AI-13). 화면은 직접 입력으로 안내한다
  | "daily_limit"

export type AnalyzeFailure = {
  ok: false
  reason: AnalyzeFailureReason
  recognition_id?: number
}

export type AnalyzeResponse = AnalyzeSuccess | AnalyzeFailure

export type TransformResult = {
  items: RecognizedItem[]
  non_food_count: number
}

export function transformRecognition(
  result: RecognitionResult,
  ingredients: readonly DictionaryIngredient[],
  aliases: readonly DictionaryAlias[],
  /** 한국 기준 오늘 (getTodayKST). 구매일이 없을 때 산 날로 쓴다 */
  today: string,
): TransformResult {
  const byName = new Map(ingredients.map((ing) => [ing.name, ing]))
  const byId = new Map(ingredients.map((ing) => [ing.id, ing]))
  const aliasToId = new Map(aliases.map((a) => [a.alias, a.ingredient_id]))
  const findIngredient = (name: string): DictionaryIngredient | undefined => {
    // 표준 이름이 정확히 같은 것을 먼저 찾고, 없으면 별명에서 찾는다
    const exact = byName.get(name)
    if (exact) return exact
    const id = aliasToId.get(name)
    return id === undefined ? undefined : byId.get(id)
  }

  const purchasedAt = result.purchased_at ?? today
  const items: RecognizedItem[] = []
  let nonFoodCount = 0

  result.items.forEach((item, aiIndex) => {
    if (!item.is_food) {
      nonFoodCount += 1
      return
    }

    const ingredient = item.name === null ? undefined : findIngredient(item.name.trim())
    const unmatched = ingredient === undefined
    const storageType =
      ingredient && isStorageType(ingredient.storage_type) ? ingredient.storage_type : null
    const amount = toInventoryAmount(item)
    const expiry = fillExpiry(item.expires_at, purchasedAt, storageType, ingredient)

    items.push({
      ai_index: aiIndex,
      raw_name: item.raw_name,
      ingredient_id: ingredient?.id ?? null,
      name: ingredient?.name ?? null,
      unmatched,
      // 사전에서 못 찾았으면 사람이 골라야 하므로 강조한다
      needs_review: item.needs_review || unmatched,
      quantity: amount.quantity,
      unit: amount.unit,
      storage_type: storageType,
      purchased_at: purchasedAt,
      expires_at: expiry.expires_at,
      expires_source: expiry.expires_source,
      price: item.price,
      package_amount: item.package_amount,
      amount_unit: item.amount_unit,
    })
  })

  return { items, non_food_count: nonFoodCount }
}

/**
 * 냉장고에 넣을 수량과 단위 (설계 문서 6-2).
 * - 포장 용량을 알면 g이나 ml로 바꾼다. "서울우유 1L 2팩" → 2 × 1000ml = 2000ml
 * - 아니면 kg은 g으로, L는 ml로 바꾼다. 나머지 단위(팩, 봉, 단)는 받은 그대로 둔다
 * - 수량을 모르면 지어내지 않고 비워 둔다. 포장 용량만 알아도 포장 1개로 보지 않는다
 */
export function toInventoryAmount(
  item: Pick<RecognitionItem, "quantity" | "unit" | "package_amount" | "amount_unit">,
): { quantity: number | null; unit: string | null } {
  const { quantity, unit, package_amount: packageAmount, amount_unit: amountUnit } = item
  if (quantity === null) return { quantity: null, unit }

  if (packageAmount !== null && amountUnit !== null) {
    // 1.1 × 1000 = 1100.0000000000002 같은 소수 오차를 없앤다 (toStoredAmount와 같다)
    return { quantity: Math.round(quantity * packageAmount * 1000) / 1000, unit: amountUnit }
  }
  if (unit !== null && isUnit(unit)) return toStoredAmount(quantity, unit)
  return { quantity, unit }
}

/**
 * 소비기한 채우기.
 * - 포장지 날짜가 있으면 그대로, 출처 package
 * - 없으면 산 날 + 그 보관 위치의 기본 일수, 출처 estimated
 * - 미등록이거나 그 위치 기본값이 없으면 날짜와 출처 모두 null (미등록은 확인 화면에서 재료를 고를 때 계산한다)
 */
function fillExpiry(
  packageDate: string | null,
  purchasedAt: string,
  storageType: StorageType | null,
  ingredient: DictionaryIngredient | undefined,
): Pick<RecognizedItem, "expires_at" | "expires_source"> {
  if (packageDate !== null) return { expires_at: packageDate, expires_source: "package" }
  if (!ingredient || storageType === null) return { expires_at: null, expires_source: null }
  const estimated = calcExpiryDate(purchasedAt, storageType, ingredient)
  return estimated === null
    ? { expires_at: null, expires_source: null }
    : { expires_at: estimated, expires_source: "estimated" }
}
