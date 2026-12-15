"use server";

import { redirect, RedirectType } from "next/navigation";
import { safeNextPath } from "@/lib/safe-next-path";
import { createClient } from "@/lib/supabase/server";

// 사진 보관 동의 저장 (PRIV-2). 동의 화면(/consent)과 온보딩 첫 단계가 부른다.
// 동의 여부의 기준은 profiles.image_consent_at 하나다. 값이 있으면 동의한 것이다.
// 처음 동의한 시각을 남기려고, 이미 값이 있으면 고치지 않는다 (두 번 누름, 다른 탭에서 이미 동의).

export type ConsentResult = {
  status: "error";
  message: string;
  /** 로그인하지 않아 거절했는지. 화면이 [로그인] 버튼을 보여 준다 */
  needsLogin?: boolean;
};

async function saveConsent(): Promise<ConsentResult | null> {
  const supabase = await createClient();

  // getUser()는 Supabase 서버에 물어서 확인하므로 쿠키를 꾸며도 통과하지 못한다.
  // Server Action은 proxy가 막지 않아서 여기서 직접 확인한다 (proxy.ts)
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "error", message: "로그인 필요", needsLogin: true };

  // RLS "본인 고치기"가 본인 행만 고치게 한다. id 조건은 그래도 코드에 직접 건다
  const { error } = await supabase
    .from("profiles")
    .update({ image_consent_at: new Date().toISOString() })
    .eq("id", user.id)
    .is("image_consent_at", null);
  if (error) {
    console.error("사진 보관 동의: 저장 실패", error);
    return { status: "error", message: "저장 실패" };
  }
  return null;
}

/** 동의 화면의 [동의]. 저장하면 next 주소(가려던 사진 화면)로 간다 */
export async function giveImageConsent(next: unknown): Promise<ConsentResult> {
  const failed = await saveConsent();
  if (failed) return failed;
  // 동의 화면 기록을 가려던 화면으로 바꿔서, 뒤로 가기로 동의 화면에 다시 오지 않게 한다
  redirect(safeNextPath(typeof next === "string" ? next : null), RedirectType.replace);
}

/** 온보딩 첫 단계의 [동의]. 저장만 하고 화면이 다음 단계로 넘어간다 */
export async function giveImageConsentInOnboarding(): Promise<ConsentResult | { status: "saved" }> {
  return (await saveConsent()) ?? { status: "saved" };
}
