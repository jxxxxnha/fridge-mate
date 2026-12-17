"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { deleteUserImages } from "@/lib/user-images";

// 탈퇴 (MY-4). 지우는 것과 남기는 것은 결정 로그 L2-2를 따른다.
//
// 순서 (중간에 실패해도 다시 [탈퇴]를 누르면 처음부터 다시 된다)
// 1. 사진 지우기 (PRIV-4와 같은 함수). 실패하면 여기서 멈추고 아무것도 지우지 않는다.
// 2. 그 사람의 recognitions.image_path를 비운다. 경로의 첫 폴더가 사용자 번호라서 남기면 누구 것인지 알 수 있다.
// 3. 계정(auth.users)을 지운다. profiles, inventory, user_ingredient_prefs, push_subscriptions는 연쇄로 지워지고,
//    event_logs와 recognitions는 user_id가 비워진 채 남는다
//    (supabase/migrations/20261217150000_withdraw_keep_anonymous_logs.sql).
// 4. 이 브라우저의 로그인 쿠키를 지운다. 로그인 화면으로 보내는 일은 화면이 한다 (withdraw-form.tsx).
//
// 1~2에서 실패하면 계정과 데이터가 그대로라서 로그인한 채로 다시 시도하면 된다 (1에서 지운 사진은 돌아오지 않는다).
// 3에서 실패해도 계정은 그대로다. 3이 끝나면 로그인 세션도 같이 지워져서, 4가 실패해도 다시 로그인할 수 없다.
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
  } = await supabase.auth.getUser();
  if (!user) return { status: "error", message: "로그인 필요", needsLogin: true };

  const admin = createAdminClient();

  // 1. 사진
  const images = await deleteUserImages(admin, user.id);
  if (images.status === "failed") return { status: "error", message: "탈퇴 실패" };

  // 2. 남길 인식 기록의 사진 경로. 관리용 연결은 RLS를 건너뛰니 user_id 조건을 직접 건다
  const { error: pathError } = await admin
    .from("recognitions")
    .update({ image_path: null })
    .eq("user_id", user.id)
    .not("image_path", "is", null);
  if (pathError) {
    console.error("탈퇴: 사진 경로 비우기 실패", pathError.code, pathError.message);
    return { status: "error", message: "탈퇴 실패" };
  }

  // 3. 계정. shouldSoftDelete는 쓰지 않는다 (기본값 false). 소프트 삭제는 auth.users 행을 남겨서 연쇄 삭제가 일어나지 않는다
  const { error: deleteError } = await admin.auth.admin.deleteUser(user.id);
  if (deleteError) {
    console.error("탈퇴: 계정 지우기 실패", deleteError.status, deleteError.message);
    return { status: "error", message: "탈퇴 실패" };
  }

  // 4. 로그인 쿠키. 계정이 이미 없어서 Supabase 서버는 로그아웃 요청을 거절할 수 있지만,
  //    그때도(401·403·404) 쿠키는 지운다. 다른 기기의 세션은 3에서 계정과 함께 지워졌으니 이 브라우저만 지운다(local)
  const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
  if (signOutError) {
    // 계정은 이미 지워졌으니 탈퇴는 성공이다. 남은 쿠키로는 데이터를 읽을 수 없다 (getUser가 실패한다)
    console.error("탈퇴: 로그아웃 실패", signOutError.status, signOutError.message);
  }

  return { status: "withdrawn" };
}
