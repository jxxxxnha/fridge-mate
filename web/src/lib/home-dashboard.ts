// 홈(HOME-1, DESIGN-4 냉장고 문)에 보여 줄 것을 고르는 순수 함수. DB를 부르지 않는다.

import { getDaysLeft, getExpiryStatus } from "@/lib/expiry"

/** "오늘 먹을 것" 메모에 보여 주는 임박 재료 수 */
export const HOME_EXPIRING_LIMIT = 3
/** 추천을 거를 재료 수. 추천 함수(getRecipeRecommendations)도 앞의 10개만 쓴다 (소비기한 알림과 같다) */
export const HOME_FILTER_LIMIT = 10

/** 상태가 있음(active)인 내 재료 한 줄. 홈에서 쓰는 칸만 */
export type HomeInventoryRow = {
  ingredient_id: number
  expires_at: string | null
}

export type HomeSummary<T> = {
  /** 있음인 재료 수. 0이면 메모에 "등록된 재료 없음"을 쓰고 폴라로이드를 숨긴다 */
  total: number
  /** 임박 재료(0~3일 남음) 중 앞에서 HOME_EXPIRING_LIMIT개와 남은 날. 받은 순서 그대로. 지난 재료는 넣지 않는다 */
  expiring: { item: T; daysLeft: number }[]
  /** 임박 재료 전체 수 (expiring보다 많을 수 있다). 지난 재료는 세지 않는다 */
  expiringCount: number
  /** 지난 재료 수. 메모에는 줄로 쓰지 않고 맨 아래에 수만 쓴다 */
  expiredCount: number
  /**
   * 추천을 거를 재료 번호. 임박 재료만, 소비기한 가까운 순으로 HOME_FILTER_LIMIT개까지.
   * 메모에 보이는 3개 밖의 임박 재료도 넣는다. 같은 재료는 한 번만 넣는다. 비면 전체 추천이다
   */
  expiringIngredientIds: number[]
}

/**
 * rows는 냉장고 목록(fridge/page.tsx)과 같은 순서(소비기한 가까운 순)로 받는다.
 * 순서를 바꾸지 않고 거르기만 해서 냉장고 목록과 같은 순서가 된다.
 * 임박 기준은 냉장고 목록의 재료 카드와 같은 getExpiryStatus다 (0~3일 남음, 실온 재료 포함). 소비기한을 모르는 재료는 들어가지 않는다.
 * 지난 재료는 메모의 줄과 임박 수에 넣지 않고 수만 따로 센다. "오늘 먹을 것"에 지난 재료가 오면 먹으라는 뜻으로 읽힌다.
 * 냉장고 안과 실온 칸의 개수 줄도 이 계산을 쓴다. 털기 완료 창은 그 화면에 있는 재료만 넣어 센다 (fridge/scene-items.tsx).
 * 추천 계산도 지난 재료를 가진 재료로 세지 않는다 (설계 문서 6-5). 지난 재료로 거르면 그 재료가 "부족"으로 뜨는
 * 레시피가 추천되므로, 거를 재료에서도 뺀다 (소비기한 알림의 추천 주소와 같은 기준)
 */
export function summarizeHome<T extends HomeInventoryRow>(rows: readonly T[], today: string): HomeSummary<T> {
  const expiring: { item: T; daysLeft: number }[] = []
  let expiringCount = 0
  let expiredCount = 0
  const filterIds = new Set<number>()
  for (const row of rows) {
    if (row.expires_at === null) continue
    const status = getExpiryStatus(row.expires_at, today)
    if (status === "expired") expiredCount += 1
    if (status !== "expiring") continue
    expiringCount += 1
    if (expiring.length < HOME_EXPIRING_LIMIT) expiring.push({ item: row, daysLeft: getDaysLeft(row.expires_at, today) })
    if (filterIds.size < HOME_FILTER_LIMIT) filterIds.add(row.ingredient_id)
  }
  return {
    total: rows.length,
    expiring,
    expiringCount,
    expiredCount,
    expiringIngredientIds: [...filterIds],
  }
}

const WEEKDAYS = ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"]

/**
 * 날짜 자석에 쓸 월, 일, 요일. today는 "YYYY-MM-DD" (한국 시간 오늘, getTodayKST).
 *   "2026-12-23" → { month: "12", day: "23", weekday: "수요일" }, "2027-01-05" → { month: "1", day: "5", ... }
 */
export function getHomeDate(today: string): { month: string; day: string; weekday: string } {
  const [y, m, d] = today.split("-").map(Number)
  return {
    month: String(m),
    day: String(d),
    weekday: WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()],
  }
}
