import type { RecipesSource } from "./recipe-ingredient-filter";
import { isUuid } from "./uuid";

/** 추천 목록을 연 곳. notification은 소비기한 알림, ingredient는 재료 상세의 [이 재료로 만들 레시피]다 */
export type RecipesFrom = "notification" | "ingredient";

type RecipesPathOptions = {
  /** 레시피 검색어. 있으면 나머지 조건은 쓰지 않는다 */
  query?: string;
  ingredientIds?: readonly number[];
  source?: RecipesSource;
  from?: RecipesFrom;
  /** 알림 한 통의 번호. 알림을 누른 기록(notification_clicked)을 보낸 알림(notification_sent)과 잇는다 */
  notificationId?: string | null;
};

/** 추천 목록 주소를 만드는 공통 함수. */
export function recipesPath({ query, ingredientIds = [], source, from, notificationId }: RecipesPathOptions = {}): string {
  if (query) return `/recipes?${new URLSearchParams({ q: query })}`;
  // 로그인 복귀 주소는 사전 조회 전이므로 후보를 모두 보존한다. 서버가 유효한 앞 10개를 고른다.
  const ids = [...new Set(ingredientIds.filter((id) => Number.isSafeInteger(id) && id > 0))];
  const params = [];
  if (ids.length > 0) params.push(`ingredients=${ids.join(",")}`);
  if (source) params.push(`source=${source}`);
  if (from) params.push(`from=${from}`);
  if (from === "notification" && notificationId) params.push(`nid=${encodeURIComponent(notificationId)}`);
  return params.length > 0 ? `/recipes?${params.join("&")}` : "/recipes";
}

/**
 * 추천 목록에서 SNS 필터를 켜고 끄는 주소. 고른 재료와 재료 상세의 두 묶음(from=ingredient)은 그대로 이어 간다.
 * 알림 출처(from=notification)와 번호는 뺀다. 이어 가면 필터를 바꿀 때마다 새 방문이 되어 알림 클릭이 또 기록된다.
 */
export function recipesFilterPath({ ingredientIds, source, from }: Omit<RecipesPathOptions, "query" | "notificationId">): string {
  return recipesPath({ ingredientIds, source, from: from === "notification" ? undefined : from });
}

/** 추천 목록 주소의 from을 읽는다. 모르는 값이면 undefined */
export function recipesFromParam(from: unknown): RecipesFrom | undefined {
  return from === "notification" || from === "ingredient" ? from : undefined;
}

/** 추천 목록 주소의 from·nid에서 알림 번호를 읽는다. 알림에서 온 게 아니거나 모양이 틀리면 null */
export function notificationIdFromParams(from: unknown, nid: unknown): string | null {
  return from === "notification" && isUuid(nid) ? nid : null;
}

/** 이미 만든 알림 주소에 알림 번호를 붙인다. 발송 서버가 알림마다 번호를 만들어 붙인다 */
export function withNotificationId(url: string, notificationId: string): string {
  return `${url}${url.includes("?") ? "&" : "?"}nid=${encodeURIComponent(notificationId)}`;
}
