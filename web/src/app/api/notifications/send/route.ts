import { getDueNotifications } from "@/lib/notifications/query";
import { sendPush } from "@/lib/push/send";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllRows } from "@/lib/supabase/fetch-all-rows";

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("X-Cron-Secret") !== secret) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const counts = { sent: 0, removed: 0, failed: 0 };
  try {
    const due = await getDueNotifications();
    const supabase = createAdminClient();
    await Promise.all(due.map(async ({ userId, payload }) => {
      // 관리용 연결은 RLS를 건너뛴다. 계정별 구독만 읽고 지운다.
      const subscriptions = await fetchAllRows((from, to) => supabase.from("push_subscriptions")
        .select("id, endpoint, p256dh, auth", { count: "exact" })
        .eq("user_id", userId).order("id").range(from, to));
      if (subscriptions.error) throw subscriptions.error;

      await Promise.all(subscriptions.data.map(async (subscription) => {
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
    }));
    console.info("알림 발송 결과", counts);
    return Response.json(counts);
  } catch (error) {
    console.error("알림 발송 실패", error instanceof Error ? error.name : "unknown", counts);
    return Response.json(counts, { status: 500 });
  }
}
