import { randomUUID, timingSafeEqual } from "node:crypto";

import type { EventProperties } from "@/lib/event-log";
import { getDueNotifications } from "@/lib/notifications/query";
import { getTodayKST } from "@/lib/expiry";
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
    const now = new Date();
    const today = getTodayKST(now);
    const due = await getDueNotifications(now);
    const supabase = createAdminClient();
    const users = await Promise.allSettled(due.map(async ({ userId, itemCount, payload }) => {
      // 알림 한 통마다 번호를 붙인다. 누른 기록(notification_clicked)을 이 발송 기록과 잇는다 (설계 문서 6-6)
      const notificationId = randomUUID();
      const message = { ...payload, url: withNotificationId(payload.url, notificationId) };
      // 관리용 연결은 RLS를 건너뛴다. 계정별 구독만 읽고 지운다.
      const subscriptions = await fetchAllRows((from, to) => supabase.from("push_subscriptions")
        .select("id, endpoint, p256dh, auth", { count: "exact" })
        .eq("user_id", userId).order("id").range(from, to));
      if (subscriptions.error) throw subscriptions.error;
      // 대상 조회 중 한국 날짜가 바뀌면 이전 날짜의 내용으로 발송하지 않는다.
      if (getTodayKST(new Date()) !== today) return;

      // 복합 기본 키가 같은 사용자의 같은 한국 날짜 발송을 원자적으로 선점한다.
      const claim = await supabase.from("notification_delivery_claims")
        .insert({ user_id: userId, notification_date: today });
      if (claim.error?.code === "23505") return;
      if (claim.error) throw claim.error;

      let sentForUser = false;
      let deliveryUncertain = false;
      let recordPromise: Promise<void> | null = null;
      const recordSentDate = async () => {
        const { error } = await supabase.from("profiles")
          .update({ last_notified_on: today }).eq("id", userId)
          .or(`last_notified_on.is.null,last_notified_on.lt.${today}`);
        if (error) {
          counts.failed++;
          console.error("알림 발송: 날짜 기록 실패", error.code);
        }
      };
      try {
        if (getTodayKST(new Date()) !== today) return;
        const devices = await Promise.allSettled(subscriptions.data.map(async (subscription) => {
          if (getTodayKST(new Date()) !== today) return;
          const result = await sendPush(subscription, message);
          if (result === "sent") {
            counts.sent++;
            sentForUser = true;
            recordPromise ??= recordSentDate();
          }
          else if (result === "failed" || result === "uncertain") {
            counts.failed++;
            if (result === "uncertain") deliveryUncertain = true;
          }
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
            deliveryUncertain = true;
            console.error("알림 발송: 기기 처리 실패", device.reason instanceof Error ? device.reason.name : "unknown");
          }
        }
      } finally {
        if (sentForUser) {
          if (recordPromise) await recordPromise;
        } else if (!deliveryUncertain) {
          // 전송 실패는 전달 여부가 불분명할 수 있다. 확실히 보내지 않은 경우에만 선점을 푼다.
          const { error } = await supabase.from("notification_delivery_claims")
            .delete().eq("user_id", userId).eq("notification_date", today);
          if (error) {
            counts.failed++;
            console.error("알림 발송: 선점 해제 실패", error.code);
          }
        }
      }
      // 한 기기에라도 보냈으면 한 통으로 남긴다. 기록이 실패해도 발송 결과는 그대로다
      if (sentForUser) {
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
