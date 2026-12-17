"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/**
 * 로그아웃: 이 기기의 알림을 지우고, 로그인 쿠키를 지우고, 로그인 화면으로 보낸다.
 * 로그인 화면으로 가면 돌아오는 값이 없다. 로그아웃하지 못했을 때만 값이 온다.
 * endpoint는 이 기기의 알림 주소다. 브라우저만 알아서 화면이 넘긴다 (NOTI-3). 알림을 켜지 않았으면 null이다.
 */
export async function signOut(endpoint: unknown): Promise<{ status: "error" }> {
  const supabase = await createClient();

  // 로그인이 풀린 뒤에는 지울 수 없어서 먼저 지운다. RLS에 더해 user_id로 한 번 더 제한한다.
  // 지우지 못해도 로그아웃은 막지 않는다. 로그아웃한 뒤 화면이 브라우저 쪽 알림도 꺼서(cutPushAfterLogout) 이 기기로는 오지 않는다
  if (typeof endpoint === "string") {
    const { data: claims } = await supabase.auth.getClaims();
    const userId = claims?.claims?.sub;
    if (userId) {
      const { error } = await supabase
        .from("push_subscriptions")
        .delete()
        .eq("user_id", userId)
        .eq("endpoint", endpoint);
      if (error) console.error("로그아웃: 알림 기기 지우기 실패", error.code);
    }
  }

  const { error } = await supabase.auth.signOut();
  if (error) {
    console.error("로그아웃 실패", error);
    return { status: "error" };
  }
  redirect("/login");
}
