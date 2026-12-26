"use server";

import { redirect, RedirectType } from "next/navigation";
import { safeNextPath } from "@/lib/safe-next-path";
import { createClient } from "@/lib/supabase/server";

// 사진 보관 동의 저장 (PRIV-2). 동의 화면(/consent), 마이페이지의 동의 화면(/my/consent), 온보딩 첫 단계가 부른다.
// 동의 여부의 기준은 profiles.image_consent_at 하나다. 값이 있으면 동의한 것이다.
// 처음 동의한 시각을 남기려고, 이미 값이 있으면 DB 함수(give_image_consent)가 고치지 않는다 (두 번 누름, 다른 탭에서 이미 동의).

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

  // 로그인한 사용자는 image_consent_at을 직접 고칠 수 없다. DB 함수가 본인 행에 지금 시각을 채운다
  // (supabase/migrations/20261216140000_image_consent_server_only.sql)
  const { error } = await supabase.rpc("give_image_consent");
  if (error) {
    // 28000 로그인 안 함: 위에서 확인한 사이 로그인이 풀린 경우
    if (error.code === "28000") {
      return { status: "error", message: "로그인 필요", needsLogin: true };
    }
    // P0002 profiles 행 없음 등. 사용자가 고칠 수 있는 일이 아니라 모두 저장 실패로 보여 준다
    console.error("사진 보관 동의: 저장 실패", error);
    return { status: "error", message: "저장 실패" };
  }
  // "saved"와 "already_consented"(두 번 누름, 다른 탭에서 이미 동의) 모두 성공으로 본다
  return null;
}

/** 동의 화면의 [동의]. 저장하면 next 주소로 간다 (가려던 사진 화면. 마이페이지에서는 같은 화면을 다시 그려 동의한 날을 보여 준다) */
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
