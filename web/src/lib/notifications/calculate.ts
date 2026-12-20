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

/** itemCount는 알림에 담긴 식재료 수다 (같은 식재료는 한 번). 행동 기록 notification_sent에 쓴다 */
export type DueNotification = { userId: string; itemCount: number; payload: PushPayload };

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
  // 같은 식재료를 여러 번 등록했어도 가장 가까운 소비기한 한 건만 알린다.
  const seen = new Set<number>();
  const distinct = eligible.filter((item) => {
    if (seen.has(item.ingredient_id)) return false;
    seen.add(item.ingredient_id);
    return true;
  });
  const shown = distinct.slice(0, 2);
  const rest = distinct.length - shown.length;
  const body = shown.map((item) => `${item.name} ${formatDaysLeft(item.daysLeft)}`).join(", ")
    + (rest > 0 ? ` 외 ${rest}개` : "");
  const ingredientIds = distinct.map((item) => item.ingredient_id).slice(0, 10);
  return {
    userId: profile.id,
    itemCount: distinct.length,
    payload: {
      title: "소비기한 알림",
      body,
      url: recipesPath({ ingredientIds, from: "notification" }),
    },
  };
}
