import { timingSafeEqual } from "node:crypto";

import { getDueNotifications } from "@/lib/notifications/query";
import { sendPush } from "@/lib/push/send";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllRows } from "@/lib/supabase/fetch-all-rows";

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
    const users = await Promise.allSettled(due.map(async ({ userId, payload }) => {
      // 관리용 연결은 RLS를 건너뛴다. 계정별 구독만 읽고 지운다.
      const subscriptions = await fetchAllRows((from, to) => supabase.from("push_subscriptions")
        .select("id, endpoint, p256dh, auth", { count: "exact" })
        .eq("user_id", userId).order("id").range(from, to));
      if (subscriptions.error) throw subscriptions.error;

      const devices = await Promise.allSettled(subscriptions.data.map(async (subscription) => {
        const result = await sendPush(subscription, payload);
        if (result === "sent") counts.sent++;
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
