// 소비기한 계산. DB를 부르지 않는 순수 함수만 둔다.
// 등록(빈 소비기한 채우기), 냉장고 목록(임박 표시), 레시피 추천, 알림 문구가 모두 이 기준을 쓴다.
// 날짜는 모두 "YYYY-MM-DD" 문자열로 주고받는다 (설계 문서 6-3). 다른 모양이 들어오면 오류를 낸다.

/**
 * 임박 기준. 남은 날이 이 값 이하(0 포함)면 임박.
 * 모든 사용자에게 같은 고정값이다. 사용자가 고르는 1~10일은 알림 시점이고, 이 값과 따로 쓴다 (설계 문서 6-3).
 */
export const EXPIRING_DAYS = 3;

const STORAGE_TYPES = ["fridge", "freezer", "room"] as const;

/** 보관 위치 코드 (설계 문서 6-3) */
export type StorageType = (typeof STORAGE_TYPES)[number];

/** 소비기한 상태: 지남 expired, 임박 expiring, 여유 fresh */
export type ExpiryStatus = "expired" | "expiring" | "fresh";

/** 식재료 사전(ingredients)의 보관 위치별 기본 소비기한. DB 행을 그대로 넘겨도 된다. */
export type ShelfLife = {
  shelf_life_fridge_days: number | null;
  shelf_life_freezer_days: number | null;
  shelf_life_room_days: number | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * DB 타입에서 storage_type은 그냥 string이다. 정해진 코드 값인지 확인하고 StorageType으로 좁힌다.
 *
 *   if (isStorageType(row.storage_type)) calcExpiryDate(row.purchased_at, row.storage_type, ingredient);
 */
export function isStorageType(value: string): value is StorageType {
  return (STORAGE_TYPES as readonly string[]).includes(value);
}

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
 * 그 위치의 기본값이 비어 있으면 null (물·소금처럼 기한이 없는 재료도 여기에 해당한다).
 * 산 날이 없으면 오늘을 산 날로 본다.
 */
export function calcExpiryDate(
  purchasedAt: string | null,
  storageType: StorageType,
  shelfLife: ShelfLife,
): string | null {
  // 타입을 억지로 맞춰 틀린 코드("냉장" 등)가 들어오면, 조용히 "소비기한 미등록"이 되지 않게 오류를 낸다
  if (!isStorageType(storageType)) {
    throw new Error(`보관 위치는 fridge, freezer, room 중 하나여야 한다: "${storageType}"`);
  }
  const days = {
    fridge: shelfLife.shelf_life_fridge_days,
    freezer: shelfLife.shelf_life_freezer_days,
    room: shelfLife.shelf_life_room_days,
  }[storageType];

  if (days == null) return null;

  return addDays(purchasedAt ?? getTodayKST(), days);
}

/**
 * 기한 없음(물, 소금)인지. 소비기한이 비어 있고, 사전에 어느 보관 위치의 기본 소비기한도 없는 재료다 (ingredients-README.md).
 * 남은 날 자리를 비운다. 소비기한을 직접 넣었으면 그 날짜를 보여 준다.
 */
export function isNoExpiry(expiresAt: string | null, shelfLife: ShelfLife): boolean {
  return (
    expiresAt === null &&
    shelfLife.shelf_life_fridge_days === null &&
    shelfLife.shelf_life_freezer_days === null &&
    shelfLife.shelf_life_room_days === null
  );
}

/**
 * 남은 날 = 소비기한 - 오늘. 당일은 0, 지나면 음수.
 * 소비기한이 비어 있으면(null) null을 돌려준다. 화면에서는 "소비기한 미등록"으로 보여 준다.
 */
export function getDaysLeft(expiresAt: string, today?: string): number;
export function getDaysLeft(expiresAt: string | null, today?: string): number | null;
export function getDaysLeft(
  expiresAt: string | null,
  today: string = getTodayKST(),
): number | null {
  if (expiresAt == null) return null;
  return Math.round((toUtcMs(expiresAt) - toUtcMs(today)) / DAY_MS);
}

/**
 * 남은 날 표기 (FIX-3). 재료 카드와 알림 문구가 같이 쓴다. 표기를 바꿀 때는 DESIGN.md 2장도 같이 고친다.
 *   3 → "3일 남음", 0 → "오늘까지", -2 → "2일 지남", null → "소비기한 미등록"
 * 알림에는 지난 재료와 소비기한을 모르는 재료가 들어가지 않으니, 알림에서는 앞의 둘만 나온다.
 */
export function formatDaysLeft(daysLeft: number | null): string {
  if (daysLeft === null) return "소비기한 미등록";
  if (daysLeft === 0) return "오늘까지";
  if (daysLeft < 0) return `${-daysLeft}일 지남`;
  return `${daysLeft}일 남음`;
}

/**
 * 지남(음수) / 임박(0 ~ EXPIRING_DAYS) / 여유.
 * 소비기한이 비어 있으면(null) null을 돌려준다.
 */
export function getExpiryStatus(expiresAt: string, today?: string): ExpiryStatus;
export function getExpiryStatus(
  expiresAt: string | null,
  today?: string,
): ExpiryStatus | null;
export function getExpiryStatus(
  expiresAt: string | null,
  today: string = getTodayKST(),
): ExpiryStatus | null {
  if (expiresAt == null) return null;
  const daysLeft = getDaysLeft(expiresAt, today);
  if (daysLeft < 0) return "expired";
  if (daysLeft <= EXPIRING_DAYS) return "expiring";
  return "fresh";
}

// "YYYY-MM-DD"를 그날 0시(UTC)의 밀리초로 바꾼다. 시간대에 따라 날짜가 밀리지 않게 UTC로만 계산한다.
// 모양이 다르거나("2026/12/10", 시각이 붙은 값) 없는 날짜("2026-02-30")면 오류를 낸다.
// 조용히 넘어가면 NaN이 되어 "여유"로 보이기 때문이다.
function toUtcMs(date: string): number {
  if (!DATE_PATTERN.test(date)) {
    throw new Error(`날짜는 YYYY-MM-DD 형식이어야 한다: "${date}"`);
  }
  const [y, m, d] = date.split("-").map(Number);
  const ms = Date.UTC(y, m - 1, d);
  if (new Date(ms).toISOString().slice(0, 10) !== date) {
    throw new Error(`없는 날짜다: "${date}"`);
  }
  return ms;
}

function addDays(date: string, days: number): string {
  return new Date(toUtcMs(date) + days * DAY_MS).toISOString().slice(0, 10);
}
