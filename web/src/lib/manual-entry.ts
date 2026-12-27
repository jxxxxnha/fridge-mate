// 직접 입력(ADD-2)으로 받은 값을 검사하고, 냉장고 표(inventory)에 넣을 값으로 바꾼다.
// DB를 부르지 않는 순수 함수만 둔다. 화면(미리 보기)과 저장 서버 코드가 같이 쓴다.

import {
  calcExpiryDate,
  isStorageType,
  type ShelfLife,
  type StorageType,
} from "@/lib/expiry";
import { UNITS, type Unit } from "@/lib/units";

/** 폼에서 받은 그대로의 값 (모두 글자) */
export type ManualEntryInput = {
  /** 수량. 비우면 null로 저장한다 (있는데 얼마나 있는지 모름) */
  quantity: string;
  unit: string;
  storageType: string;
  /** 산 날. 비우면 null로 저장한다 */
  purchasedAt: string;
  /** 소비기한. 비우면 기본값으로 채운다 */
  expiresAt: string;
};

export type ManualEntryField = keyof ManualEntryInput;
export type ManualEntryErrors = Partial<Record<ManualEntryField, string>>;

/** inventory에 넣을 값 중 입력에서 나오는 부분 */
export type InventoryDraft = {
  quantity: number | null;
  unit: string;
  storage_type: StorageType;
  purchased_at: string | null;
  expires_at: string | null;
  expires_source: "user" | "estimated" | null;
};

export type ManualEntryResult =
  | { ok: true; draft: InventoryDraft }
  | { ok: false; errors: ManualEntryErrors };

// kg은 g으로, L는 ml로 바꿔서 저장한다 (설계 문서 6-2). 나머지 단위는 받은 그대로 둔다.
const STORED_UNITS: Partial<Record<Unit, { unit: "g" | "ml"; factor: number }>> = {
  kg: { unit: "g", factor: 1000 },
  L: { unit: "ml", factor: 1000 },
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// 수량은 보통 숫자만 받는다 ("2", "0.5"). Number()는 "1e3", "0x10", "0b11"도 숫자로 읽어서 먼저 모양을 거른다.
// 앞의 "-"는 모양에서는 받아 두고, 아래에서 "0보다 커야 함"으로 알려 준다.
const QUANTITY_PATTERN = /^-?\d+(\.\d+)?$/;

/** 한 번에 넣을 수 있는 가장 큰 수량 (넣은 단위 기준). 잘못 친 값과 계산 넘침(Infinity)을 막는다 */
export const MAX_QUANTITY = 100000;

// 날짜로 받는 범위. 9999년처럼 잘못 친 값이 소비기한 계산을 넘치게 하지 않게 한다
const MIN_DATE = "2000-01-01";
const MAX_DATE = "2099-12-31";

export function isUnit(value: string): value is Unit {
  return (UNITS as readonly string[]).includes(value);
}

/** "YYYY-MM-DD" 모양이고 실제로 있는 날짜인지 ("2026-02-30"은 아니다) */
export function isValidDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === value;
}

/**
 * 저장할 수량과 단위. 2kg → 2000g, 1.5L → 1500ml.
 * 1.1 × 1000 = 1100.0000000000002 같은 소수 오차를 없애려고 소수 셋째 자리에서 반올림한다.
 * 수량을 모르면(null) 단위만 바꾼다.
 */
export function toStoredAmount(quantity: number, unit: Unit): { quantity: number; unit: string };
export function toStoredAmount(quantity: number | null, unit: Unit): { quantity: number | null; unit: string };
export function toStoredAmount(quantity: number | null, unit: Unit): { quantity: number | null; unit: string } {
  const stored = STORED_UNITS[unit];
  if (!stored) return { quantity, unit };
  return {
    quantity: quantity === null ? null : Math.round(quantity * stored.factor * 1000) / 1000,
    unit: stored.unit,
  };
}

/** 날짜 범위(2000~2099년) 안인지. "YYYY-MM-DD"끼리는 글자 비교가 날짜 비교와 같다 */
function isInDateRange(value: string): boolean {
  return value >= MIN_DATE && value <= MAX_DATE;
}

/** 산 날 칸 검사. 비면 문제없음(null로 저장). 틀리면 이유 */
function checkPurchasedAt(value: string, today: string): string | undefined {
  if (value === "") return undefined;
  if (!isValidDate(value)) return "날짜 형식 오류";
  if (!isInDateRange(value)) return "날짜 범위 밖";
  if (value > today) return "오늘보다 늦음";
  return undefined;
}

/**
 * 소비기한 칸을 비웠을 때 채워질 날짜. 화면에서 흐리게 미리 보여 줄 때 쓴다.
 * 산 날이 비었으면 오늘을 산 날로 본다 (calcExpiryDate와 같다).
 * 그 위치 기본값이 없거나 산 날이 저장할 수 없는 값이면 null.
 */
export function previewExpiry(
  purchasedAt: string,
  storageType: StorageType,
  shelfLife: ShelfLife,
  today: string,
): string | null {
  const trimmed = purchasedAt.trim();
  if (checkPurchasedAt(trimmed, today)) return null;
  return calcExpiryDate(trimmed === "" ? today : trimmed, storageType, shelfLife);
}

/**
 * 입력을 검사하고 inventory에 넣을 값으로 바꾼다.
 * shelfLife는 고른 재료의 사전 행이다. 서버에서는 화면이 보낸 값이 아니라 DB에서 다시 읽은 행을 넘긴다.
 *
 * 소비기한:
 * - 넣었으면 그 날짜, 출처 user
 * - 비었으면 산 날 + 그 보관 위치의 기본 일수, 출처 estimated
 * - 그 위치 기본값도 없으면 날짜와 출처 모두 null
 */
export function buildInventoryDraft(
  input: ManualEntryInput,
  shelfLife: ShelfLife,
  /** 한국 기준 오늘 (getTodayKST). 산 날 확인과 빈 산 날의 소비기한 계산에 쓴다 */
  today: string,
): ManualEntryResult {
  const errors: ManualEntryErrors = {};

  const quantityText = input.quantity.trim();
  const quantity = quantityText === "" ? null : Number(quantityText);
  if (quantity === null) {
    // 비운 칸은 "얼마나 있는지 모름"이다. 막지 않고 null로 저장한다
  } else if (!QUANTITY_PATTERN.test(quantityText)) errors.quantity = "숫자가 아님";
  else if (quantity <= 0) errors.quantity = "0보다 커야 함";
  else if (quantity > MAX_QUANTITY) errors.quantity = `${MAX_QUANTITY} 이하여야 함`;

  if (!isUnit(input.unit)) errors.unit = "단위 목록에 없음";
  if (!isStorageType(input.storageType)) errors.storageType = "보관 위치 오류";

  const purchasedAt = input.purchasedAt.trim();
  const purchasedError = checkPurchasedAt(purchasedAt, today);
  if (purchasedError) errors.purchasedAt = purchasedError;

  const expiresAt = input.expiresAt.trim();
  if (expiresAt !== "") {
    if (!isValidDate(expiresAt)) errors.expiresAt = "날짜 형식 오류";
    else if (!isInDateRange(expiresAt)) errors.expiresAt = "날짜 범위 밖";
    else if (purchasedAt !== "" && !purchasedError && expiresAt < purchasedAt) {
      errors.expiresAt = "산 날보다 빠름";
    }
  }

  // 위에서 확인했으면 여기서는 좁혀진 값이다. 틀린 값이면 변환하지 않는다
  const stored =
    errors.quantity || errors.unit ? null : toStoredAmount(quantity, input.unit as Unit);
  // 0.0000004kg처럼 바꾼 뒤 0이 되는 값은 "0보다 커야 함" 규칙을 피해 가므로 막는다
  if (stored && stored.quantity !== null && stored.quantity <= 0) errors.quantity = "너무 작음";

  if (!stored || Object.keys(errors).length > 0) return { ok: false, errors };

  const storageType = input.storageType as StorageType;
  const purchased = purchasedAt === "" ? null : purchasedAt;

  let expires: string | null;
  let expiresSource: InventoryDraft["expires_source"];
  if (expiresAt !== "") {
    expires = expiresAt;
    expiresSource = "user";
  } else {
    expires = calcExpiryDate(purchased ?? today, storageType, shelfLife);
    expiresSource = expires == null ? null : "estimated";
  }

  return {
    ok: true,
    draft: {
      quantity: stored.quantity,
      unit: stored.unit,
      storage_type: storageType,
      purchased_at: purchased,
      expires_at: expires,
      expires_source: expiresSource,
    },
  };
}
