import { randomUUID, timingSafeEqual } from "node:crypto";

import type { EventProperties } from "@/lib/event-log";
import { getDueNotifications } from "@/lib/notifications/query";
import { sendPush } from "@/lib/push/send";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllRows } from "@/lib/supabase/fetch-all-rows";
import { withNotificationId } from "@/lib/recipes-path";

function hasCronSecret(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const expected = Buffer.from(secret);
  const supplied = Buffer.from(request.headers.get("X-Cron-Secret") ?? "");
  const padded = Buffer.alloc(expected.length);
  supplied.copy(padded, 0, 0, expected.length);
  return timingSafeEqual(expected, padded) && supplied.length === expected.length;
}

export async function POST(request: Request) {
  if (!hasCronSecret(request)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const counts = { sent: 0, removed: 0, failed: 0 };
  try {
    const due = await getDueNotifications();
    const supabase = createAdminClient();
    const users = await Promise.allSettled(due.map(async ({ userId, itemCount, payload }) => {
      // 알림 한 통마다 번호를 붙인다. 누른 기록(notification_clicked)을 이 발송 기록과 잇는다 (설계 문서 6-6)
      const notificationId = randomUUID();
      const message = { ...payload, url: withNotificationId(payload.url, notificationId) };
      let delivered = false;
      // 관리용 연결은 RLS를 건너뛴다. 계정별 구독만 읽고 지운다.
      const subscriptions = await fetchAllRows((from, to) => supabase.from("push_subscriptions")
        .select("id, endpoint, p256dh, auth", { count: "exact" })
        .eq("user_id", userId).order("id").range(from, to));
      if (subscriptions.error) throw subscriptions.error;

      const devices = await Promise.allSettled(subscriptions.data.map(async (subscription) => {
        const result = await sendPush(subscription, message);
        if (result === "sent") {
          counts.sent++;
          delivered = true;
        }
        else if (result === "failed") counts.failed++;
        else {
          const { error } = await supabase.from("push_subscriptions").delete()
            .eq("id", subscription.id).eq("user_id", userId);
          if (error) {
            counts.failed++;
            console.error("알림 발송: 구독 삭제 실패", error.code);
          } else counts.removed++;
        }
      }));
      for (const device of devices) {
        if (device.status === "rejected") {
          counts.failed++;
          console.error("알림 발송: 기기 처리 실패", device.reason instanceof Error ? device.reason.name : "unknown");
        }
      }
      // 한 기기에라도 보냈으면 한 통으로 남긴다. 기록이 실패해도 발송 결과는 그대로다
      if (delivered) {
        const properties: EventProperties["notification_sent"] = { notification_id: notificationId, item_count: itemCount };
        const { error } = await supabase.from("event_logs")
          .insert({ user_id: userId, event_name: "notification_sent", properties });
        if (error) console.error("알림 발송: 발송 기록 실패", error.code);
      }
    }));
    for (const user of users) {
      if (user.status === "rejected") {
        counts.failed++;
        console.error("알림 발송: 계정 처리 실패", user.reason instanceof Error ? user.reason.name : "unknown");
      }
    }
    console.info("알림 발송 결과", counts);
    return Response.json(counts);
  } catch (error) {
    console.error("알림 발송 실패", error instanceof Error ? error.name : "unknown", counts);
    return Response.json(counts, { status: 500 });
  }
}
