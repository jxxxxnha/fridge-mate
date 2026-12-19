// 확인 화면에서 사용자가 고친 내역 (registration_completed의 edits, 설계 문서 6-6). DB를 부르지 않는 순수 함수다.

import type { EditField, RegistrationEdits } from "@/lib/event-log"
import type { SaveItemInput } from "@/lib/recognition-save"
import type { RecognizedItem } from "@/lib/recognition-transform"
import { formatReviewQuantity } from "@/lib/review-draft"

const FIELDS: readonly EditField[] = [
  "ingredient_id",
  "quantity",
  "unit",
  "expires_at",
  "storage_type",
  "purchased_at",
]

/**
 * 확인 화면이 처음 보여 준 품목과 저장 요청의 품목을 ai_index로 맞춰 비교한다.
 * 고친 칸의 이름만 남기고 값은 남기지 않는다.
 */
export function compareEdits(
  shown: readonly RecognizedItem[],
  saved: readonly SaveItemInput[],
): RegistrationEdits {
  const savedByAiIndex = new Map(saved.map((item) => [item.ai_index, item]))
  const changed: RegistrationEdits["changed"] = []
  let removed = 0
  for (const before of shown) {
    const after = savedByAiIndex.get(before.ai_index)
    if (!after) {
      removed += 1
      continue
    }
    const fields = FIELDS.filter((field) => !isSame(field, before, after))
    if (fields.length > 0) changed.push({ ai_index: before.ai_index, fields })
  }
  return { added: saved.filter((item) => item.ai_index === null).length, removed, changed }
}

function isSame(field: EditField, before: RecognizedItem, after: SaveItemInput): boolean {
  // 편집 창을 열었다 닫기만 해도 수량은 화면에 보인 글자에서 다시 읽는다. 보이는 글자가 같으면 고치지 않은 것이다
  if (field === "quantity") {
    return before.quantity !== null && formatReviewQuantity(before.quantity) === formatReviewQuantity(after.quantity)
  }
  return before[field] === after[field]
}
