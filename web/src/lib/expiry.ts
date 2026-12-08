// 소비기한 계산. DB를 부르지 않는 순수 함수만 둔다.
// 등록(빈 소비기한 채우기), 냉장고 목록(임박 표시), 레시피 추천이 모두 이 기준을 쓴다.
// 날짜는 모두 "YYYY-MM-DD" 문자열로 주고받는다 (설계 문서 6-3).

/**
 * 기본 임박 기준. 남은 날이 이 값 이하(0 포함)면 임박.
 * "곧 상함" 기준이 회의에서 정해지면 이 숫자만 바꾼다.
 */
export const EXPIRING_DAYS = 3;

/**
 * 사용자가 고를 수 있는 임박 기준 범위 (IA·시안: 1~10일).
 * 사용자 설정은 아직 저장할 곳이 없다. 생기면 그 값을 getExpiryStatus의 expiringDays로 넘긴다.
 */
export const EXPIRING_DAYS_MIN = 1;
export const EXPIRING_DAYS_MAX = 10;

/** 보관 위치 코드 (설계 문서 6-3) */
export type StorageType = "fridge" | "freezer" | "room";

/** 소비기한 상태: 지남 expired, 임박 expiring, 여유 fresh */
export type ExpiryStatus = "expired" | "expiring" | "fresh";

/** 식재료 사전(ingredients)의 보관 위치별 기본 소비기한. DB 행을 그대로 넘겨도 된다. */
export type ShelfLife = {
  shelf_life_fridge_days: number | null;
  shelf_life_freezer_days: number | null;
  shelf_life_room_days: number | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 한국 시간 기준 오늘 날짜.
 * Vercel 서버는 UTC로 돌아서 그냥 new Date()로 날짜를 뽑으면 한국 0~9시에 하루 늦게 나온다.
 * now는 확인용으로만 넘긴다. 평소에는 비워 둔다.
 */
export function getTodayKST(now: Date = new Date()): string {
  // en-CA 형식이 YYYY-MM-DD로 나온다
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * 기본 소비기한 = 산 날 + 그 보관 위치의 기본 일수.
 * 그 위치의 기본값이 비어 있으면 null. 산 날이 없으면 오늘을 산 날로 본다.
 */
export function calcExpiryDate(
  purchasedAt: string | null,
  storageType: StorageType,
  shelfLife: ShelfLife,
): string | null {
  const days = {
    fridge: shelfLife.shelf_life_fridge_days,
    freezer: shelfLife.shelf_life_freezer_days,
    room: shelfLife.shelf_life_room_days,
  }[storageType];

  if (days == null) return null;

  return addDays(purchasedAt ?? getTodayKST(), days);
}

/** 남은 날 = 소비기한 - 오늘. 당일은 0, 지나면 음수. */
export function getDaysLeft(
  expiresAt: string,
  today: string = getTodayKST(),
): number {
  return Math.round((toUtcMs(expiresAt) - toUtcMs(today)) / DAY_MS);
}

/**
 * 지남(음수) / 임박(0 ~ expiringDays) / 여유.
 * expiringDays를 비우면 기본 기준(EXPIRING_DAYS)을 쓴다.
 */
export function getExpiryStatus(
  expiresAt: string,
  today: string = getTodayKST(),
  expiringDays: number = EXPIRING_DAYS,
): ExpiryStatus {
  const daysLeft = getDaysLeft(expiresAt, today);
  if (daysLeft < 0) return "expired";
  if (daysLeft <= expiringDays) return "expiring";
  return "fresh";
}

// "YYYY-MM-DD"를 그날 0시(UTC)의 밀리초로 바꾼다. 시간대에 따라 날짜가 밀리지 않게 UTC로만 계산한다.
function toUtcMs(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function addDays(date: string, days: number): string {
  return new Date(toUtcMs(date) + days * DAY_MS).toISOString().slice(0, 10);
}
