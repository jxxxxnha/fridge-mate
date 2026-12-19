import "server-only";

import { createAdminClient } from "../supabase/admin";
import { fetchAllRows } from "../supabase/fetch-all-rows";
import { calculateNotification, type DueNotification, type NotificationItem } from "./calculate";

/** 현재 한국 시각에 알림을 받을 계정과 내용을 조회한다. 발송은 NOTI-5가 맡는다. */
export async function getDueNotifications(now: Date = new Date()): Promise<DueNotification[]> {
  const hour = Number(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Seoul", hour: "2-digit", hourCycle: "h23",
  }).format(now));
  const supabase = createAdminClient();
  const profiles = await fetchAllRows((from, to) => supabase.from("profiles")
    .select("id, notify_hour, notify_days_before", { count: "exact" })
    .eq("notify_hour", hour).order("id").range(from, to));
  if (profiles.error) throw profiles.error;

  const results = await Promise.all(profiles.data.map(async (profile) => {
    // 관리용 연결은 RLS를 건너뛴다. 두 조회 모두 계정 번호로 제한한다.
    const subscription = await supabase.from("push_subscriptions").select("id")
      .eq("user_id", profile.id).limit(1);
    if (subscription.error) throw subscription.error;
    if (!subscription.data?.length) return null;

    const inventory = await fetchAllRows((from, to) => supabase.from("inventory")
      .select("id, user_id, ingredient_id, expires_at, status, ingredients(name)", { count: "exact" })
      .eq("user_id", profile.id).eq("status", "active").not("expires_at", "is", null)
      .order("id").range(from, to));
    if (inventory.error) throw inventory.error;
    const items: NotificationItem[] = inventory.data.map((row) => ({
      id: row.id,
      user_id: row.user_id,
      ingredient_id: row.ingredient_id,
      expires_at: row.expires_at,
      status: row.status,
      name: row.ingredients.name,
    }));
    return calculateNotification(profile, items, now);
  }));
  return results.filter((result): result is DueNotification => result !== null);
}
