import "server-only"

import type { SupabaseClient } from "@supabase/supabase-js"

import { RECOGNITION_BUCKET } from "@/lib/photo-path"
import type { Database } from "@/lib/supabase/database.types"

// 한 사람의 사진을 사진 보관함에서 모두 지운다. 탈퇴(MY-4)가 부르고, PRIV-4도 같은 함수를 쓴다.
// 사진 보관함에는 지우기 규칙이 없어서(DB-3) 비밀 열쇠로 만든 관리용 연결(createAdminClient)만 넘긴다.
//
// 경로 목록은 DB 함수 user_image_paths가 한 번에 뽑는다. 첫 폴더가 그 사람 번호인 파일과 그 사람이 올린 파일이다
// (supabase/migrations/20261217150000_withdraw_keep_anonymous_logs.sql).
// Storage API의 목록(list)은 폴더 한 단계씩만 보여 줘서, 규칙과 다른 깊이로 올라간 파일을 놓칠 수 있다.

/** Storage API의 remove 한 번에 넘기는 경로 수. 너무 많으면 요청 하나가 커진다 */
const REMOVE_CHUNK = 100

export type DeleteUserImagesResult =
  | { status: "deleted"; count: number }
  | { status: "failed" }

export async function deleteUserImages(
  admin: SupabaseClient<Database>,
  userId: string,
): Promise<DeleteUserImagesResult> {
  const paths = await listUserImagePaths(admin, userId)
  if (paths === null) return { status: "failed" }

  for (let i = 0; i < paths.length; i += REMOVE_CHUNK) {
    const { error } = await admin.storage.from(RECOGNITION_BUCKET).remove(paths.slice(i, i + REMOVE_CHUNK))
    if (error) {
      console.error("사진 지우기: 지우기 실패", error.message)
      return { status: "failed" }
    }
  }

  // remove는 없는 경로를 건너뛰고 오류를 내지 않는다. 정말 다 지워졌는지 목록을 다시 본다.
  // 지우는 동안 새로 올라간 사진도 여기서 걸리고, 실패로 돌려서 탈퇴가 계정을 지우지 않는다.
  // 이 확인 뒤에 올라간 사진은 잡지 못한다. 그래서 탈퇴는 계정을 지운 뒤 이 함수를 한 번 더 부른다
  const left = await listUserImagePaths(admin, userId)
  if (left === null) return { status: "failed" }
  if (left.length > 0) {
    console.error("사진 지우기: 지운 뒤에도 남음", left.length)
    return { status: "failed" }
  }
  return { status: "deleted", count: paths.length }
}

async function listUserImagePaths(admin: SupabaseClient<Database>, userId: string): Promise<string[] | null> {
  const { data, error } = await admin.rpc("user_image_paths", { p_user_id: userId })
  if (error) {
    console.error("사진 지우기: 경로 목록 실패", error.code, error.message)
    return null
  }
  return data ?? []
}
