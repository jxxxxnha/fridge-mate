// 알림 설정 값 (MY-2). 설정 화면과 저장이 같이 쓴다.
// 범위는 profiles의 notify_hour, notify_days_before, *_notify_hour에 걸린 check와 같다. 바꿀 때는 마이그레이션도 같이 바꾼다.

/** 알림을 받을 수 있는 시각. 정각 단위, 한국 시간 */
export const NOTIFY_HOURS: readonly number[] = Array.from({ length: 24 }, (_, hour) => hour);

/** 소비기한 며칠 전부터 알릴지 */
export const NOTIFY_DAYS_BEFORE: readonly number[] = Array.from({ length: 10 }, (_, i) => i + 1);

/** 17 → "오후 5시". 0시와 12시는 "오전 12시"로 쓰면 어느 쪽인지 헷갈려서 "밤 12시", "낮 12시"로 쓴다 */
export function formatNotifyHour(hour: number): string {
  if (hour === 0) return "밤 12시";
  if (hour === 12) return "낮 12시";
  return hour < 12 ? `오전 ${hour}시` : `오후 ${hour - 12}시`;
}

/** 3 → "3일 전" */
export function formatNotifyDaysBefore(days: number): string {
  return `${days}일 전`;
}

/** 레시피 추천 알림을 보내는 끼니 */
export type Meal = "breakfast" | "lunch" | "dinner";

export const MEALS: readonly { meal: Meal; label: string }[] = [
  { meal: "breakfast", label: "아침" },
  { meal: "lunch", label: "점심" },
  { meal: "dinner", label: "저녁" },
];

/** 끼니마다 고를 수 있는 시각. profiles의 *_notify_hour에 걸린 check와 같다 */
export const MEAL_HOURS: Readonly<Record<Meal, readonly number[]>> = {
  breakfast: [5, 6, 7, 8, 9, 10],
  lunch: [11, 12, 13, 14],
  dinner: [15, 16, 17, 18, 19, 20, 21],
};

/** 켜기·끄기를 저장하는 칸. 모두 계정에 하나다 */
export const NOTIFY_SWITCHES = [
  "expiry_notify_enabled",
  "recipe_notify_enabled",
  "breakfast_notify_enabled",
  "lunch_notify_enabled",
  "dinner_notify_enabled",
] as const;
export type NotifySwitch = (typeof NOTIFY_SWITCHES)[number];

/** 설정 화면이 읽는 값 */
export type NotificationPrefs = {
  notify_hour: number;
  notify_days_before: number;
  breakfast_notify_hour: number;
  lunch_notify_hour: number;
  dinner_notify_hour: number;
} & Record<NotifySwitch, boolean>;

