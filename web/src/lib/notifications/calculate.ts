import { formatDaysLeft, getDaysLeft, getTodayKST } from "../expiry";
import { recipesPath } from "../recipes-path";
import type { PushPayload } from "../push/types";

export type NotificationProfile = {
  id: string;
  notify_hour: number;
  notify_days_before: number;
};

export type NotificationItem = {
  user_id: string;
  id: number;
  ingredient_id: number;
  name: string;
  expires_at: string | null;
  status: string;
};

export type DueNotification = { userId: string; payload: PushPayload };

/** DB 조회 없이, 한 계정의 알림 한 통을 계산한다. */
export function calculateNotification(
  profile: NotificationProfile,
  items: readonly NotificationItem[],
  now: Date = new Date(),
): DueNotification | null {
  const hour = Number(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Seoul", hour: "2-digit", hourCycle: "h23",
  }).format(now));
  if (hour !== profile.notify_hour) return null;

  const today = getTodayKST(now);
  const eligible = items.flatMap((item) => {
    if (item.user_id !== profile.id || item.status !== "active" || item.expires_at === null) return [];
    const daysLeft = getDaysLeft(item.expires_at, today);
    if (daysLeft < 0 || daysLeft > profile.notify_days_before) return [];
    return [{ ...item, daysLeft }];
  });
  if (eligible.length === 0) return null;

  eligible.sort((a, b) => a.daysLeft - b.daysLeft || a.name.localeCompare(b.name, "ko") || a.id - b.id);
  const shown = eligible.slice(0, 2);
  const rest = eligible.length - shown.length;
  const body = shown.map((item) => `${item.name} ${formatDaysLeft(item.daysLeft)}`).join(", ")
    + (rest > 0 ? ` 외 ${rest}개` : "");
  const ingredientIds = [...new Set(eligible.map((item) => item.ingredient_id))].slice(0, 10);
  return {
    userId: profile.id,
    payload: {
      title: "소비기한 알림",
      body,
      url: recipesPath({ ingredientIds, from: "notification" }),
    },
  };
}
