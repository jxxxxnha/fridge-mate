// 마이페이지 소비 기록 캘린더 (설계 문서 2장 P1 "소비·폐기 기록 보기", 시안 04 마이페이지).
// DB를 부르지 않는 순수 함수만 둔다. 한 달치 기록은 DB 함수 consumption_calendar가 준다
// (supabase/migrations/20261225120000_consumption_calendar.sql).
// 날짜는 모두 한국 시간 "YYYY-MM-DD", 달은 "YYYY-MM"이다.

import { getIngredientPhoto } from "@/components/ingredient/ingredient-photos";
import { formatDaysLeft, getDaysLeft, getTodayKST } from "@/lib/expiry";
import { getHomeDate } from "@/lib/home-dashboard";

/** 다 먹음·버림으로 바꾼 재고 한 건 */
export type FinishedRecord = {
  ingredientId: number;
  name: string;
  status: "consumed" | "discarded";
  day: string;
  /** 소비기한. 모르면 null */
  expiresAt: string | null;
  /** 요리 완료로 다 쓴 재고. 캘린더에서는 "직접 소비"가 아니라 그 요리로 보인다 */
  byCooking: boolean;
};

/** 요리 완료 한 번 */
export type CookedRecord = {
  /** 레시피가 없어졌으면 null */
  title: string | null;
  imageUrl: string | null;
  day: string;
  /** 실제로 뺀 재료. 처음 나온 순서대로 한 번씩 */
  ingredients: { ingredientId: number; name: string }[];
  /** 이 요리로 다 쓴 재고 줄 수 (날짜 카드의 "냉털 +N"). 모르면 0 */
  usedUp: number;
};

export type MonthRecords = { finished: FinishedRecord[]; cooked: CookedRecord[] };

/** 캘린더의 세 가지 기록. 개수 줄과 칸의 점이 이 순서다 */
export const RECORD_KINDS = ["eaten", "cooked", "discarded"] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

/** 기록 이름 (시안 v7 문구·용어 표) */
export const RECORD_LABELS: Readonly<Record<RecordKind, string>> = {
  eaten: "직접 소비",
  cooked: "레시피 사용",
  discarded: "폐기",
};

/** 날짜 카드의 줄 하나 */
export type DayEntry =
  | {
      kind: "cooked";
      /** 레시피 이름. 레시피가 없어졌으면 쓴 재료, 그것도 없으면 "레시피" */
      name: string;
      imageUrl: string | null;
      /** 이름 아래 줄의 쓴 재료 ("애호박 · 두부"). 이름이 이미 재료이거나 쓴 재료가 없으면 null */
      ingredients: string | null;
      /** 오른쪽 표시. 다 쓴 재고가 있으면 "냉털 +N", 없으면 "레시피 사용" (cookedTag) */
      tag: string;
    }
  | { kind: "eaten"; name: string; photo: string | null }
  | { kind: "discarded"; name: string; photo: string | null; note: string | null };

/** 캘린더 칸에 겹쳐 그리는 재료 그림 하나. x, y는 칸의 그림 자리 가운데에서 옮기는 px */
export type DayObject = {
  key: string;
  photo: string;
  discarded: boolean;
  size: number;
  x: number;
  y: number;
  rotate: number;
};

export type CalendarDay = {
  day: string;
  date: number;
  /** 날짜 카드 제목. "12월 16일 수요일" */
  title: string;
  isToday: boolean;
  /** 오늘보다 뒤. 기록이 없고 누를 수 없다 */
  isFuture: boolean;
  /** 이 날 있는 기록 종류 (RECORD_KINDS 순서) */
  kinds: RecordKind[];
  objects: DayObject[];
  /** 날짜 카드의 줄. 레시피 사용, 직접 소비, 폐기 순서이고, 같은 종류는 일어난 순서다 */
  entries: DayEntry[];
  /** 화면 읽기용 이름. "12월 16일 수요일, 오늘, 레시피 사용 두부 된장찌개, 폐기 팽이버섯" */
  label: string;
};

export type CalendarMonth = {
  month: string;
  /** 화면에 보이는 달. 시안 그대로 "2026 · 12월" */
  title: string;
  /** 화면 읽기용 달. "2026년 12월" */
  spokenTitle: string;
  /** 1일 앞의 빈칸 수. 주는 일요일에 시작한다 */
  leadingBlanks: number;
  days: CalendarDay[];
  /** 개수 줄. 재료 개수 기준이다 (시안 v7): 직접 소비·폐기는 재고 수, 레시피 사용은 요리마다 쓴 재료 수를 더한 값 */
  counts: Readonly<Record<RecordKind, number>>;
};

/** 칸 하나에 그리는 재료 그림 수 (디자인 담당 결정 2026-12-25). 나머지는 날짜 카드에서 본다 */
export const CELL_OBJECT_LIMIT = 3;
/** "이번 달 냉털 성공" 카드에 붙이는 재료 그림 수 */
export const SAVED_PHOTO_LIMIT = 2;

// 그림 수별 자리와 크기 (시안 04의 칸 그림). 첫 그림이 가장 크다
const OBJECT_SLOTS: readonly (readonly { size: number; x: number; y: number }[])[] = [
  [{ size: 46, x: 0, y: 0 }],
  [
    { size: 36, x: -8, y: -3 },
    { size: 28, x: 12, y: 10 },
  ],
  [
    { size: 38, x: -8, y: -4 },
    { size: 24, x: 12, y: 6 },
    { size: 22, x: 2, y: 18 },
  ],
];
/** 그림 기울기 범위 (도). 날짜와 재료로 정해서 다시 열어도 같다 */
const MAX_TILT = 30;

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** "2026-12-16" → "2026-12" */
export function monthOf(day: string): string {
  return day.slice(0, 7);
}

/** 달을 앞뒤로 옮긴다. shiftMonth("2027-01", -1) → "2026-12" */
export function shiftMonth(month: string, delta: number): string {
  const [year, monthNumber] = month.split("-").map(Number);
  const index = year * 12 + monthNumber - 1 + delta;
  return `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** 그달 1일. DB 함수에 이 날짜를 넘긴다 */
export function firstDayOf(month: string): string {
  return `${month}-01`;
}

/**
 * 주소의 ?month=YYYY-MM을 보여 줄 달로 바꾼다. 없거나 모양이 틀리면 이번 달이다.
 * 이번 달보다 뒤면 이번 달로, 가입한 달(firstMonth)보다 앞이면 가입한 달로 맞춘다. firstMonth가 null이면 앞쪽은 맞추지 않는다.
 */
export function resolveMonth(
  param: string | string[] | undefined,
  currentMonth: string,
  firstMonth: string | null,
): string {
  const month = typeof param === "string" && MONTH_PATTERN.test(param) ? param : currentMonth;
  if (month >= currentMonth) return currentMonth;
  if (firstMonth !== null && month < firstMonth) return firstMonth < currentMonth ? firstMonth : currentMonth;
  return month;
}

/** 그달을 보여 주는 마이페이지 주소. 이번 달은 ?month 없이 쓴다 */
export function myPagePath(month: string, currentMonth: string): string {
  return month === currentMonth ? "/my" : `/my?month=${month}`;
}

/** DB의 시각(profiles.created_at 등)이 한국 시간으로 어느 달인지. 읽을 수 없으면 null */
export function monthOfTimestamp(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const time = new Date(value);
  if (Number.isNaN(time.getTime())) return null;
  return monthOf(getTodayKST(time));
}

/** "2026-12-16" → "12월 16일 수요일" */
export function formatDayTitle(day: string): string {
  const { month, day: date, weekday } = getHomeDate(day);
  return `${month}월 ${date}일 ${weekday}`;
}

/**
 * DB 함수가 준 값을 읽는다. 맨 위 모양이 틀리면 null이다 (화면은 캘린더를 숨긴다).
 * 줄 하나의 모양이 틀리면 그 줄만 뺀다. 사용자가 자기 행동 기록을 직접 남길 수 있어서 값을 믿지 않는다.
 */
export function parseMonthRecords(data: unknown): MonthRecords | null {
  if (!isObject(data) || !Array.isArray(data.finished) || !Array.isArray(data.cooked)) return null;

  const finished: FinishedRecord[] = [];
  for (const row of data.finished) {
    if (!isObject(row)) continue;
    const { ingredient_id, name, status, day, expires_at, by_cooking } = row;
    if (!isId(ingredient_id) || !isText(name) || !isDay(day)) continue;
    if (status !== "consumed" && status !== "discarded") continue;
    finished.push({
      ingredientId: ingredient_id,
      name,
      status,
      day,
      expiresAt: isDay(expires_at) ? expires_at : null,
      byCooking: by_cooking === true,
    });
  }

  const cooked: CookedRecord[] = [];
  for (const row of data.cooked) {
    if (!isObject(row) || !isDay(row.day)) continue;
    const ingredients = Array.isArray(row.ingredients)
      ? row.ingredients.flatMap((item) =>
          isObject(item) && isId(item.ingredient_id) && isText(item.name)
            ? [{ ingredientId: item.ingredient_id, name: item.name }]
            : [],
        )
      : [];
    cooked.push({
      title: isText(row.title) ? row.title : null,
      imageUrl: isText(row.image_url) ? row.image_url : null,
      day: row.day,
      ingredients,
      usedUp: isCount(row.used_up) ? row.used_up : 0,
    });
  }

  return { finished, cooked };
}

/** 날짜 카드에서 요리 줄 오른쪽 표시 (디자인 담당 결정 2026-12-25). 그 요리로 다 쓴 재고가 있으면 "냉털 +N" */
export function cookedTag(usedUp: number): string {
  return usedUp > 0 ? `냉털 +${usedUp}` : RECORD_LABELS.cooked;
}

type DayRecords = {
  cooked: CookedRecord[];
  eaten: FinishedRecord[];
  discarded: FinishedRecord[];
  /** 요리로 다 쓴 재고 (byCooking). 칸에는 요리 재료 중 이것만 그린다 */
  usedByCooking: FinishedRecord[];
};

const emptyDayRecords = (): DayRecords => ({ cooked: [], eaten: [], discarded: [], usedByCooking: [] });

/**
 * 한 달 캘린더를 만든다. records에 다른 달 기록이 섞여 있으면 뺀다.
 * 직접 소비는 다 먹음으로 바꾼 재고, 레시피 사용은 요리 완료, 폐기는 버린 재고다.
 * 요리로 다 쓴 재고(byCooking)는 그 요리에 들어 있으니 직접 소비로 세지 않는다.
 * 개수는 재료 개수 기준이라 레시피 사용은 요리마다 쓴 재료 수를 더한다 (된장찌개 한 번에 재료 4개면 4).
 */
export function buildCalendarMonth(month: string, records: MonthRecords, today: string): CalendarMonth {
  const [year, monthNumber] = month.split("-").map(Number);
  const dayCount = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const leadingBlanks = new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay();

  const byDay = new Map<string, DayRecords>();
  const recordsOf = (day: string) => {
    let found = byDay.get(day);
    if (!found) {
      found = emptyDayRecords();
      byDay.set(day, found);
    }
    return found;
  };
  for (const record of records.cooked) {
    if (monthOf(record.day) === month) recordsOf(record.day).cooked.push(record);
  }
  for (const record of records.finished) {
    if (monthOf(record.day) !== month) continue;
    if (record.status === "discarded") recordsOf(record.day).discarded.push(record);
    else if (record.byCooking) recordsOf(record.day).usedByCooking.push(record);
    else recordsOf(record.day).eaten.push(record);
  }

  const counts: Record<RecordKind, number> = { eaten: 0, cooked: 0, discarded: 0 };
  const days: CalendarDay[] = [];
  for (let date = 1; date <= dayCount; date++) {
    const day = `${month}-${String(date).padStart(2, "0")}`;
    const dayRecords = byDay.get(day) ?? emptyDayRecords();
    counts.eaten += dayRecords.eaten.length;
    counts.discarded += dayRecords.discarded.length;
    for (const record of dayRecords.cooked) counts.cooked += record.ingredients.length;
    days.push(buildDay(day, date, dayRecords, today));
  }

  return {
    month,
    title: `${year} · ${monthNumber}월`,
    spokenTitle: `${year}년 ${monthNumber}월`,
    leadingBlanks,
    days,
    counts,
  };
}

function buildDay(day: string, date: number, records: DayRecords, today: string): CalendarDay {
  const isToday = day === today;
  const isFuture = day > today;

  const entries: DayEntry[] = [
    ...records.cooked.map((record) => ({
      kind: "cooked" as const,
      name: cookedName(record, " · "),
      imageUrl: record.imageUrl,
      ingredients:
        record.title !== null && record.ingredients.length > 0
          ? record.ingredients.map((item) => item.name).join(" · ")
          : null,
      tag: cookedTag(record.usedUp),
    })),
    ...records.eaten.map((record) => ({ kind: "eaten" as const, name: record.name, photo: getIngredientPhoto(record.name) })),
    ...records.discarded.map((record) => ({
      kind: "discarded" as const,
      name: record.name,
      photo: getIngredientPhoto(record.name),
      // 버린 날 기준 남은 날 (시안: "1일 지남"). 소비기한을 모르면 쓰지 않는다
      note: record.expiresAt === null ? null : formatDaysLeft(getDaysLeft(record.expiresAt, record.day)),
    })),
  ];

  // 칸에는 그날 다 쓴 재료만 그린다 (디자인 담당 결정 2026-12-25, 시안 v7의 16일 칸).
  // 요리 재료는 그 요리로 다 쓴 재고만 넣고, 조금만 쓴 재료는 날짜 카드에서 본다
  const picked = pickObjects([
    ...records.usedByCooking.map((record) => ({
      ingredientId: record.ingredientId,
      name: record.name,
      kind: "cooked" as const,
    })),
    ...records.eaten.map((record) => ({ ingredientId: record.ingredientId, name: record.name, kind: "eaten" as const })),
    ...records.discarded.map((record) => ({
      ingredientId: record.ingredientId,
      name: record.name,
      kind: "discarded" as const,
    })),
  ]);
  const slots = picked.length === 0 ? [] : OBJECT_SLOTS[picked.length - 1];
  const objects = picked.map((item, index) => ({
    key: item.key,
    photo: item.photo,
    discarded: item.discarded,
    ...slots[index],
    rotate: tilt(`${day}:${item.ingredientId}`),
  }));

  const title = formatDayTitle(day);
  const labelParts = [title];
  if (isToday) labelParts.push("오늘");
  const names: Record<RecordKind, string[]> = {
    cooked: records.cooked.map((record) => cookedName(record, " ")),
    eaten: records.eaten.map((record) => record.name),
    discarded: records.discarded.map((record) => record.name),
  };
  // 날짜 카드와 같은 순서로 읽는다
  for (const kind of ["cooked", "eaten", "discarded"] as const) {
    if (names[kind].length > 0) labelParts.push(`${RECORD_LABELS[kind]} ${names[kind].join(", ")}`);
  }
  if (entries.length === 0 && !isFuture) labelParts.push("기록 없음");

  return {
    day,
    date,
    title,
    isToday,
    isFuture,
    kinds: RECORD_KINDS.filter((kind) => records[kind].length > 0),
    objects,
    entries,
    label: labelParts.join(", "),
  };
}

type ObjectCandidate = { ingredientId: number; name: string; kind: RecordKind };
type PickedObject = { key: string; ingredientId: number; photo: string; discarded: boolean };

/**
 * 칸에 그릴 재료를 CELL_OBJECT_LIMIT개까지 고른다. candidates는 요리로 다 쓴 재료, 직접 소비한 재료, 폐기한 재료 순서다.
 * 같은 재료는 처음 것 하나만, 사진이 없는 재료는 건너뛴다. 다만 다 쓴 그림(색)과 버린 그림(회색)은 따로 센다.
 * 같은 날 두부 한 모는 요리에 다 쓰고 한 모는 버렸으면 두 그림이 다 들어간다.
 * 그날 있는 종류마다 먼저 하나씩 넣고 남는 자리를 순서대로 채운다. 재료가 많은 요리가 있어도 버린 재료가 칸에서 빠지지 않게 한다.
 * 고른 것은 처음 순서대로 둔다. 첫 그림이 가장 크다
 */
function pickObjects(candidates: ObjectCandidate[]): PickedObject[] {
  const seen = new Set<string>();
  const usable: (PickedObject & { kind: RecordKind })[] = [];
  for (const candidate of candidates) {
    const photo = getIngredientPhoto(candidate.name);
    const discarded = candidate.kind === "discarded";
    const key = `${discarded ? "discarded" : "used"}:${candidate.ingredientId}`;
    if (photo === null || seen.has(key)) continue;
    seen.add(key);
    usable.push({ key, ingredientId: candidate.ingredientId, photo, discarded, kind: candidate.kind });
  }

  const chosen = new Set<number>();
  for (const kind of ["cooked", "eaten", "discarded"] as const) {
    const first = usable.findIndex((item) => item.kind === kind);
    if (first !== -1 && chosen.size < CELL_OBJECT_LIMIT) chosen.add(first);
  }
  for (let index = 0; index < usable.length && chosen.size < CELL_OBJECT_LIMIT; index++) chosen.add(index);

  return usable
    .filter((_, index) => chosen.has(index))
    .map(({ key, ingredientId, photo, discarded }) => ({ key, ingredientId, photo, discarded }));
}

// 요리 이름. 레시피가 없어졌으면 쓴 재료를 separator로 이어 대신하고, 재료도 없으면 "레시피"다
function cookedName(record: CookedRecord, separator: string): string {
  return record.title ?? (record.ingredients.map((item) => item.name).join(separator) || "레시피");
}

/**
 * 처음 펼칠 날짜 카드. 이번 달이면 오늘이다.
 * 지난 달이면 기록이 있는 마지막 날, 기록이 없으면 그달 마지막 날이다.
 */
export function defaultSelectedDay(calendar: CalendarMonth, today: string): string {
  if (monthOf(today) === calendar.month) return today;
  const recorded = calendar.days.filter((day) => day.entries.length > 0);
  return (recorded.at(-1) ?? calendar.days[calendar.days.length - 1]).day;
}

export type SavedSummary = { count: number; photos: string[] };

/**
 * "이번 달 냉털 성공" (디자인 담당 결정 2026-12-25): 이번 달에 버리지 않고 다 쓴 재고 수.
 * 다 먹음으로 바꾼 재고와 요리로 다 쓴 재고를 모두 센다. 되돌린 재고는 DB 함수에서 이미 빠진다.
 * 그림은 최근에 다 쓴 재료부터 SAVED_PHOTO_LIMIT개. 같은 재료는 한 번, 사진이 없는 재료는 건너뛴다
 */
export function summarizeSaved(records: MonthRecords, month: string): SavedSummary {
  const used = records.finished.filter((record) => record.status === "consumed" && monthOf(record.day) === month);
  const photos: string[] = [];
  const seen = new Set<number>();
  for (const record of used.toReversed()) {
    if (photos.length === SAVED_PHOTO_LIMIT) break;
    const photo = getIngredientPhoto(record.name);
    if (photo === null || seen.has(record.ingredientId)) continue;
    seen.add(record.ingredientId);
    photos.push(photo);
  }
  return { count: used.length, photos };
}

// 날짜와 재료로 정하는 기울기. 같은 날 같은 재료는 늘 같은 각도다 (FNV-1a)
function tilt(seed: string): number {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index++) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % (MAX_TILT * 2 + 1)) - MAX_TILT;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

// 모양만 보지 않고 실제 있는 날짜인지도 본다. 틀린 날짜가 남은 날 계산에 들어가면 오류가 난다
function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !DAY_PATTERN.test(value)) return false;
  const [year, month, date] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date)).toISOString().slice(0, 10) === value;
}
