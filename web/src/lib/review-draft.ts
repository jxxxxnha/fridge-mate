// 인식 결과 확인 화면(ADD-5)의 상태를 다루는 순수 함수. DB를 부르지 않는다.
// 분석 결과(RecognizedItem)를 화면이 고칠 수 있는 품목(ReviewDraft)으로 바꾸고, 저장해도 되는지 본다.

import type { StorageType } from "@/lib/expiry"
import { isUnit } from "@/lib/manual-entry"
import type { RecognizedItem } from "@/lib/recognition-transform"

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
  }))
}

/**
 * 저장하기 전에 사용자가 꼭 고쳐야 하는 것 (결정 로그 L1-10, L1-12).
 * - unmatched: 사전 재료를 고르지 않음 ("미등록")
 * - noQuantity: 수량이 비어 있음 (inventory.quantity는 비울 수 없다)
 * - badUnit: 단위가 비었거나 단위 목록(UNITS)에 없음
 * - noStorage: 보관 위치가 없음 (미등록 품목은 재료를 고를 때 채워진다)
 */
export type ReviewIssues = {
  unmatched: boolean
  noQuantity: boolean
  badUnit: boolean
  noStorage: boolean
}

export function reviewIssues(draft: ReviewDraft): ReviewIssues {
  return {
    unmatched: draft.ingredient_id === null,
    noQuantity: draft.quantity === null,
    badUnit: draft.unit === null || !isUnit(draft.unit),
    noStorage: draft.storage_type === null,
  }
}

export function hasBlockingIssue(draft: ReviewDraft): boolean {
  return Object.values(reviewIssues(draft)).some(Boolean)
}

/**
 * 목록에서 강조할지. AI가 "확인 필요"로 준 품목과, 저장 전에 고쳐야 하는 품목을 강조한다.
 * - "unmatched": 미등록. 이름 자리에 원문을 보여 주고 "미등록"을 붙인다
 * - "review": 확인 필요
 * - null: 강조하지 않음
 */
export function highlightOf(draft: ReviewDraft): "unmatched" | "review" | null {
  const issues = reviewIssues(draft)
  if (issues.unmatched) return "unmatched"
  if (draft.needs_review || hasBlockingIssue(draft)) return "review"
  return null
}
