"use server";

import { redirect, RedirectType } from "next/navigation";
import { onboardingPath, safeNextPath } from "@/lib/safe-next-path";
import { createClient } from "@/lib/supabase/server";

// 베타 초대 코드 넣기 (BETA-6). 코드 입력 화면(/invite)의 [확인]이 부른다.
// 코드 확인과 횟수 세기는 DB 함수 redeem_invite_code가 한 트랜잭션에서 한다
// (supabase/migrations/20261219120000_beta_invite_codes.sql).
// 통과하면 로그인 토큰을 새로 받아 초대 표시(app_metadata.beta_invited)를 넣는다. 그래야 proxy가 DB를 읽지 않고 통과시킨다.
// 그다음 온보딩을 마치지 않았으면 온보딩으로, 마쳤으면 next로 간다.

export type InviteResult = {
  status: "error";
  message: string;
  /** 로그인하지 않아 거절했는지. 화면이 [로그인] 버튼을 보여 준다 */
  needsLogin?: boolean;
};

/** 코드 칸에 넣을 수 있는 가장 긴 길이. DB의 invite_codes.code 길이 제한과 같다 */
const MAX_CODE_LENGTH = 32;

export async function redeemInviteCode(code: unknown, next: unknown): Promise<InviteResult> {
  const target = safeNextPath(typeof next === "string" ? next : null);
  const trimmed = typeof code === "string" ? code.trim() : "";
  if (trimmed === "" || trimmed.length > MAX_CODE_LENGTH) {
    return { status: "error", message: "맞지 않는 코드" };
  }

  const supabase = await createClient();

  // getUser()는 Supabase 서버에 물어서 확인하므로 쿠키를 꾸며도 통과하지 못한다.
  // Server Action은 proxy가 막지 않아서 여기서 직접 확인한다 (proxy.ts)
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "error", message: "로그인 필요", needsLogin: true };

  const { data, error } = await supabase.rpc("redeem_invite_code", { p_code: trimmed });
  if (error) {
    // 28000 로그인 안 함: 위에서 확인한 사이 로그인이 풀린 경우
    if (error.code === "28000") return { status: "error", message: "로그인 필요", needsLogin: true };
    // P0002 profiles 행 없음 등. 사용자가 고칠 수 있는 일이 아니라 모두 확인 실패로 보여 준다
    console.error("초대 코드: 확인 실패", error.code, error.message);
    return { status: "error", message: "확인 실패" };
  }

  const status = (data as { status?: string } | null)?.status;
  if (status === "invalid") return { status: "error", message: "맞지 않는 코드" };
  if (status === "used_up") return { status: "error", message: "다 쓴 코드" };
  if (status !== "joined" && status !== "already_invited") {
    console.error("초대 코드: 알 수 없는 응답", status);
    return { status: "error", message: "확인 실패" };
  }

  // 새 토큰에 초대 표시가 들어간다. 실패해도 proxy가 DB를 보고 통과시키고 그때 다시 받는다 (lib/supabase/proxy.ts)
  const { error: refreshError } = await supabase.auth.refreshSession();
  if (refreshError) console.error("초대 코드: 토큰 새로 받기 실패", refreshError.status);

  // 온보딩 여부를 보지 못하면 온보딩으로 보낸다. 이미 마쳤으면 온보딩 화면이 next로 보낸다
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("onboarded_at")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError) console.error("초대 코드: 온보딩 여부 확인 실패", profileError.code);
  // 코드 입력 화면 기록을 바꿔서, 뒤로 가기로 다시 오지 않게 한다
  if (profileError || profile?.onboarded_at === null) redirect(onboardingPath(target), RedirectType.replace);
  redirect(target, RedirectType.replace);
}
