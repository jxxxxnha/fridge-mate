// 홈 대시보드(HOME-1)에 보여 줄 것을 고르는 순수 함수. DB를 부르지 않는다.

import { getExpiryStatus, isStorageType, type StorageType } from "@/lib/expiry"

/** 홈에 보여 주는 임박 재료 수 */
export const HOME_EXPIRING_LIMIT = 5
/** 홈에 보여 주는 추천 레시피 수 */
export const HOME_RECIPE_LIMIT = 3
/** 추천을 거를 재료 수. 추천 함수(getRecipeRecommendations)도 앞의 10개만 쓴다 (소비기한 알림과 같다) */
export const HOME_FILTER_LIMIT = 10

/** 상태가 있음(active)인 내 재료 한 줄. 홈에서 쓰는 칸만 */
export type HomeInventoryRow = {
  ingredient_id: number
  expires_at: string | null
  storage_type: string
}

export type HomeSummary<T> = {
  /** 있음인 재료 수. 0이면 홈은 첫 재료 등록 안내만 보여 준다 */
  total: number
  /** 임박과 지남 중 앞에서 HOME_EXPIRING_LIMIT개. 받은 순서 그대로 */
  expiring: T[]
  /** 임박과 지남 전체 수 (expiring보다 많을 수 있다) */
  expiringCount: number
  /** 보관 위치별 재료 수. 정해진 코드 밖의 값은 세지 않는다 */
  storageCounts: Record<StorageType, number>
  /**
   * 추천을 거를 재료 번호. 지난 재료는 빼고 임박 재료만, 소비기한 가까운 순으로 HOME_FILTER_LIMIT개까지.
   * 화면에 보이는 5개 밖의 임박 재료도 넣는다. 같은 재료는 한 번만 넣는다. 비면 전체 추천이다
   */
  expiringIngredientIds: number[]
}

/**
 * rows는 냉장고 목록(fridge/page.tsx)과 같은 순서(소비기한 가까운 순)로 받는다.
 * 순서를 바꾸지 않고 거르기만 해서, 지난 재료가 맨 위에 오고 냉장고 목록과 같은 순서가 된다.
 * 임박 기준은 냉장고 목록의 재료 카드와 같은 getExpiryStatus다. 소비기한을 모르는 재료는 들어가지 않는다.
 * 추천 계산은 지난 재료를 가진 재료로 세지 않는다 (설계 문서 6-5). 지난 재료로 거르면 그 재료가 "부족"으로 뜨는
 * 레시피가 추천되므로, 거를 재료에서는 뺀다 (소비기한 알림의 추천 주소와 같은 기준)
 */
export function summarizeHome<T extends HomeInventoryRow>(rows: readonly T[], today: string): HomeSummary<T> {
  const storageCounts: Record<StorageType, number> = { fridge: 0, freezer: 0, room: 0 }
  const allExpiring: T[] = []
  const filterIds = new Set<number>()
  for (const row of rows) {
    if (isStorageType(row.storage_type)) storageCounts[row.storage_type] += 1
    const status = getExpiryStatus(row.expires_at, today)
    if (status === "expired" || status === "expiring") allExpiring.push(row)
    if (status === "expiring" && filterIds.size < HOME_FILTER_LIMIT) filterIds.add(row.ingredient_id)
  }
  return {
    total: rows.length,
    expiring: allExpiring.slice(0, HOME_EXPIRING_LIMIT),
    expiringCount: allExpiring.length,
    storageCounts,
    expiringIngredientIds: [...filterIds],
  }
}
