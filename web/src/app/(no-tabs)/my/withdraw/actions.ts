"use server";

import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { deleteUserImages } from "@/lib/user-images";

// 탈퇴 (MY-4). 지우는 것과 남기는 것은 결정 로그 L2-2를 따른다.
//
// 순서 (중간에 실패해도 다시 [탈퇴]를 누르면 처음부터 다시 된다)
// 1. 사진 지우기 (PRIV-4와 같은 함수). 실패하면 여기서 멈추고 아무것도 지우지 않는다.
// 2. 계정(auth.users)을 지운다. 한 트랜잭션에서 아래가 함께 일어난다.
//    - profiles가 연쇄로 지워지기 직전에 트리거가 남길 기록(event_logs, recognitions)에 임의 번호(anon_id)를 붙이고
//      recognitions.image_path를 비운다. 가입일은 withdrawn_users에 남긴다
//      (supabase/migrations/20261217170000_withdraw_anonymize_on_profile_delete.sql).
//    - inventory, user_ingredient_prefs, push_subscriptions는 연쇄로 지워지고,
//      event_logs와 recognitions는 user_id가 비워진 채 임의 번호만 달고 남는다
//      (supabase/migrations/20261217150000_withdraw_keep_anonymous_logs.sql).
// 3. 사진을 한 번 더 지운다. 1과 2 사이 몇 초 동안 다른 기기나 탭에서 올라간 사진이 있을 수 있다.
//    사진 경로 목록은 폴더 이름으로도 찾으므로 계정을 지운 뒤에도 된다. 실패해도 탈퇴는 끝났으니 기록만 남긴다.
// 4. 이 브라우저의 로그인 쿠키를 지운다. 로그인 화면으로 보내는 일은 화면이 한다 (withdraw-form.tsx).
//
// 1에서 실패하면 계정과 데이터가 그대로라서 로그인한 채로 다시 시도하면 된다 (지운 사진은 돌아오지 않는다).
// 2에서 실패해도 계정과 기록은 그대로다 (트리거가 한 일도 같이 되돌려진다).
// 2가 끝나면 로그인 세션도 같이 지워진다. 응답을 받지 못해 화면에 "탈퇴 실패"가 떠서 다시 누르면,
// 남은 쿠키로 getUser가 user_not_found를 받는다. 그때는 이미 탈퇴한 것으로 보고 쿠키만 지운다.
//
// 계정을 지우는 일은 비밀 열쇠(admin.ts)로만 할 수 있다. 그래서 지울 사용자 번호는 화면이 보낸 값이 아니라
// 로그인 쿠키를 Supabase 서버에 물어 확인한 본인 번호(getUser)만 쓴다.

export type WithdrawResult =
  | { status: "withdrawn" }
  | {
      status: "error";
      message: string;
      /** 로그인하지 않아 거절했는지. 화면이 [로그인] 버튼을 보여 준다 */
      needsLogin?: boolean;
    };

export async function withdraw(): Promise<WithdrawResult> {
  const supabase = await createClient();

  // getUser()는 Supabase 서버에 물어서 확인하므로 쿠키를 꾸며도 통과하지 못한다.
  // Server Action은 proxy가 막지 않아서 여기서 직접 확인한다 (proxy.ts)
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  // 인증 서버가 잠깐 응답하지 않으면 로그인 여부를 모른다. [로그인]이 아니라 다시 시도하게 한다
  if (isAuthRetryableFetchError(authError)) return { status: "error", message: "탈퇴 실패" };
  // 계정은 이미 지워졌는데 쿠키가 남은 경우 (위 주석). auth-js는 이때 쿠키를 지우지 않아서 여기서 지운다
  if (authError?.code === "user_not_found") {
    await signOutHere(supabase);
    return { status: "withdrawn" };
  }
  if (!user) return { status: "error", message: "로그인 필요", needsLogin: true };

  const admin = createAdminClient();

  // 1. 사진
  const images = await deleteUserImages(admin, user.id);
  if (images.status === "failed") return { status: "error", message: "탈퇴 실패" };

  // 2. 계정. shouldSoftDelete는 쓰지 않는다 (기본값 false). 소프트 삭제는 auth.users 행을 남겨서 연쇄 삭제와 트리거가 일어나지 않는다
  const { error: deleteError } = await admin.auth.admin.deleteUser(user.id);
  if (deleteError) {
    console.error("탈퇴: 계정 지우기 실패", deleteError.status, deleteError.message);
    return { status: "error", message: "탈퇴 실패" };
  }

  // 3. 사이에 올라간 사진
  const leftover = await deleteUserImages(admin, user.id);
  if (leftover.status === "failed") console.error("탈퇴: 계정을 지운 뒤 사진 지우기 실패");

  // 4. 로그인 쿠키
  await signOutHere(supabase);
  return { status: "withdrawn" };
}

/**
 * 이 브라우저의 로그인 쿠키를 지운다. 다른 기기의 세션은 계정과 함께 지워졌으니 이 브라우저만 지운다(local).
 * local은 Supabase 서버에 묻기 전에 쿠키부터 지운다. 계정이 없어 서버가 거절해도(401·403·404) 오류로 보지 않는다.
 * 그 밖의 오류여도 계정은 이미 지워졌으니 탈퇴는 성공이다. 남은 쿠키로는 데이터를 읽을 수 없다 (getUser가 실패한다)
 */
async function signOutHere(supabase: Awaited<ReturnType<typeof createClient>>) {
  const { error } = await supabase.auth.signOut({ scope: "local" });
  if (error) console.error("탈퇴: 로그아웃 실패", error.status, error.message);
}
