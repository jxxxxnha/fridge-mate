// AI 서버가 돌려준 인식 결과의 양식 검사 (ADD-4). DB를 부르지 않는 순수 함수만 둔다.
// 양식은 설계 문서 6-4와 ai-server/app/schemas.py를 따른다. 양식이 바뀌면 이 파일도 같은 PR에서 고친다.
//
// AI 서버가 이미 같은 규칙으로 검사해서 보내지만, 받는 쪽에서도 한 번 더 본다.
// 양식이 어긋난 결과를 저장하거나 화면에 넘기지 않고 "오류"로 처리하기 위해서다 (ADD-4 Issue 4번).

import { isValidDate } from "@/lib/manual-entry"
import { SOURCE_TYPE_LABELS, type SourceType } from "@/lib/source-type"

export type RecognitionItem = {
  raw_name: string
  name: string | null
  unmatched: boolean
  is_food: boolean
  quantity: number | null
  unit: string | null
  package_amount: number | null
  amount_unit: "g" | "ml" | null
  price: number | null
  expires_at: string | null
  needs_review: boolean
  confidence: number | null
}

export type RecognitionResult = {
  source_type: SourceType
  store_name: string | null
  purchased_at: string | null
  total_price: number | null
  items: RecognitionItem[]
  /** LLM이 실패해서 규칙으로 만든 예비 결과인지. AI 서버는 예비 결과일 때만 이 칸을 보낸다 */
  fallback: boolean
}

export type ParseResult =
  | { ok: true; result: RecognitionResult }
  /** reason은 서버 기록용이다. 받은 값은 넣지 않는다 */
  | { ok: false; reason: string }

const RESULT_KEYS = ["source_type", "store_name", "purchased_at", "total_price", "items"] as const
// 없어도 되는 칸. 이 칸을 모르는 AI 서버의 답과 예전에 저장한 기록에는 없다
const OPTIONAL_RESULT_KEYS = ["fallback"] as const
const ITEM_KEYS = [
  "raw_name",
  "name",
  "unmatched",
  "is_food",
  "quantity",
  "unit",
  "package_amount",
  "amount_unit",
  "price",
  "expires_at",
  "needs_review",
  "confidence",
] as const

class ShapeError extends Error {}

/**
 * 받은 JSON이 6-4 양식에 맞는지 본다.
 * - 칸이 모두 있어야 하고, 표에 없는 칸이 있으면 안 된다 (AI 서버는 기본값 칸도 항상 보낸다). fallback만 없어도 된다
 * - 숫자·참거짓 칸은 형식을 바꿔 주지 않는다 ("5800"은 숫자가 아니다)
 * - source_type은 요청한 종류와 같아야 한다
 * - 칸끼리의 규칙(checkConsistency)도 지켜야 한다
 *
 * AI 서버는 칸끼리 맞지 않는 값을 null로 비우거나 표시를 바꿔서 보낸다 (schemas.py의 model_validator).
 * 그래서 받는 쪽에서 규칙이 깨져 있으면 고쳐 쓰지 않고 양식 위반으로 본다. AI 원본은 받은 그대로 저장해야 하기 때문이다.
 */
export function parseRecognitionResult(value: unknown, expected: SourceType): ParseResult {
  try {
    const obj = asObject(value, "결과")
    checkKeys(obj, RESULT_KEYS, "결과", OPTIONAL_RESULT_KEYS)

    if (obj.source_type !== expected) {
      throw new ShapeError(`source_type이 요청한 종류(${expected})와 다름`)
    }
    if (!Array.isArray(obj.items)) throw new ShapeError("items가 목록이 아님")

    const result: RecognitionResult = {
      source_type: expected,
      store_name: optionalText(obj.store_name, "store_name"),
      purchased_at: optionalDate(obj.purchased_at, "purchased_at"),
      total_price: optionalWon(obj.total_price, "total_price"),
      items: obj.items.map((item, i) => parseItem(item, `items[${i}]`)),
      fallback: "fallback" in obj ? bool(obj.fallback, "fallback") : false,
    }
    checkConsistency(result)
    return { ok: true, result }
  } catch (error) {
    if (error instanceof ShapeError) return { ok: false, reason: error.message }
    throw error
  }
}

/** 칸끼리의 규칙 (설계 문서 6-4 "이 양식에서 꼭 지킬 것", schemas.py의 model_validator) */
function checkConsistency(result: RecognitionResult) {
  if (result.source_type === "photo") {
    // 사진에는 영수증에만 있는 칸이 없다
    if (result.store_name !== null) throw new ShapeError("사진인데 store_name이 있음")
    if (result.purchased_at !== null) throw new ShapeError("사진인데 purchased_at이 있음")
    if (result.total_price !== null) throw new ShapeError("사진인데 total_price가 있음")
    if (result.fallback) throw new ShapeError("사진인데 fallback이 true")
  }

  result.items.forEach((item, i) => {
    const where = `items[${i}]`
    if (result.source_type === "photo" && item.price !== null) {
      throw new ShapeError(`사진인데 ${where}.price가 있음`)
    }
    // 영수증과 주문내역에는 포장지 소비기한이 없다
    if (result.source_type !== "photo" && item.expires_at !== null) {
      throw new ShapeError(`${SOURCE_TYPE_LABELS[result.source_type]}인데 ${where}.expires_at이 있음`)
    }
    // 포장 용량은 숫자와 단위가 같이 있거나 같이 비어 있어야 한다
    if ((item.package_amount === null) !== (item.amount_unit === null)) {
      throw new ShapeError(`${where}.package_amount와 amount_unit 중 하나만 있음`)
    }
    if (item.is_food && item.name === null && !item.unmatched) {
      throw new ShapeError(`${where}: 음식인데 name이 없고 unmatched가 false`)
    }
    if (item.is_food && (item.name === null || item.quantity === null) && !item.needs_review) {
      throw new ShapeError(`${where}: 음식인데 name이나 quantity가 없고 needs_review가 false`)
    }
  })
}

function parseItem(value: unknown, where: string): RecognitionItem {
  const obj = asObject(value, where)
  checkKeys(obj, ITEM_KEYS, where)

  const rawName = optionalText(obj.raw_name, `${where}.raw_name`)
  if (rawName === null) throw new ShapeError(`${where}.raw_name이 비어 있음`)

  const amountUnit = obj.amount_unit
  if (amountUnit !== null && amountUnit !== "g" && amountUnit !== "ml") {
    throw new ShapeError(`${where}.amount_unit이 g, ml이 아님`)
  }

  const confidence = optionalNumber(obj.confidence, `${where}.confidence`)
  if (confidence !== null && (confidence < 0 || confidence > 1)) {
    throw new ShapeError(`${where}.confidence가 0~1 밖`)
  }

  return {
    raw_name: rawName,
    name: optionalText(obj.name, `${where}.name`),
    unmatched: bool(obj.unmatched, `${where}.unmatched`),
    is_food: bool(obj.is_food, `${where}.is_food`),
    quantity: optionalPositive(obj.quantity, `${where}.quantity`),
    unit: optionalText(obj.unit, `${where}.unit`),
    package_amount: optionalPositive(obj.package_amount, `${where}.package_amount`),
    amount_unit: amountUnit,
    price: optionalWon(obj.price, `${where}.price`),
    expires_at: optionalDate(obj.expires_at, `${where}.expires_at`),
    needs_review: bool(obj.needs_review, `${where}.needs_review`),
    confidence,
  }
}

function asObject(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ShapeError(`${where}가 객체가 아님`)
  }
  return value as Record<string, unknown>
}

function checkKeys(
  obj: Record<string, unknown>,
  keys: readonly string[],
  where: string,
  optionalKeys: readonly string[] = [],
) {
  for (const key of keys) {
    if (!(key in obj)) throw new ShapeError(`${where}에 ${key} 칸이 없음`)
  }
  for (const key of Object.keys(obj)) {
    if (!keys.includes(key) && !optionalKeys.includes(key)) throw new ShapeError(`${where}에 양식에 없는 칸 ${key}`)
  }
}

function bool(value: unknown, where: string): boolean {
  if (typeof value !== "boolean") throw new ShapeError(`${where}가 참거짓이 아님`)
  return value
}

// AI 서버는 빈 글자를 null로 바꾸고 앞뒤 공백을 지워서 보낸다. 그래서 빈 글자는 양식 위반으로 본다
function optionalText(value: unknown, where: string): string | null {
  if (value === null) return null
  if (typeof value !== "string" || value.trim() === "") {
    throw new ShapeError(`${where}가 글자가 아님`)
  }
  return value
}

function optionalNumber(value: unknown, where: string): number | null {
  if (value === null) return null
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ShapeError(`${where}가 숫자가 아님`)
  }
  return value
}

function optionalPositive(value: unknown, where: string): number | null {
  const n = optionalNumber(value, where)
  if (n !== null && n <= 0) throw new ShapeError(`${where}가 0 이하`)
  return n
}

// DB의 금액 칸(int)에 들어가는 가장 큰 값 (schemas.py의 MAX_WON)
const MAX_WON = 2_147_483_647

// 원 단위 금액: 0 이상 MAX_WON 이하인 정수
function optionalWon(value: unknown, where: string): number | null {
  const n = optionalNumber(value, where)
  if (n !== null && (!Number.isInteger(n) || n < 0 || n > MAX_WON)) {
    throw new ShapeError(`${where}가 0 이상 ${MAX_WON} 이하 정수가 아님`)
  }
  return n
}

function optionalDate(value: unknown, where: string): string | null {
  if (value === null) return null
  if (typeof value !== "string" || !isValidDate(value)) {
    throw new ShapeError(`${where}가 YYYY-MM-DD 날짜가 아님`)
  }
  return value
}
