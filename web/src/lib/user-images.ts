import "server-only"

import type { SupabaseClient } from "@supabase/supabase-js"

import { RECOGNITION_BUCKET } from "@/lib/photo-path"
import type { Database } from "@/lib/supabase/database.types"

// 한 사람의 사진을 사진 보관함에서 모두 지운다 (PRIV-4). 탈퇴(MY-4)가 부른다.
// 사진 보관함에는 지우기 규칙이 없어서(DB-3) 비밀 열쇠로 만든 관리용 연결(createAdminClient)만 넘긴다.
// 인식에 실패했거나 저장하지 않은 사진도 같은 폴더에 있어서 함께 지워진다 (처리방침 "보관과 삭제").
//
// 경로 목록은 DB 함수 user_image_paths가 뽑는다. 첫 폴더가 그 사람 번호인 파일과 그 사람이 올린 파일이다
// (supabase/migrations/20261217150000_withdraw_keep_anonymous_logs.sql).
// Storage API의 목록(list)은 폴더 한 단계씩만 보여 줘서, 규칙과 다른 깊이로 올라간 파일을 놓칠 수 있다.
//
// Supabase API는 함수 결과도 한 번에 정해진 줄 수(Max Rows, 기본 1000)까지만 돌려준다.
// 그래서 "목록 받기 → 지우기"를 목록이 빌 때까지 되풀이한다. 한 번에 받는 줄 수가 얼마든 상관없다.

/** Storage API의 remove 한 번에 넘기는 경로 수. 너무 많으면 요청 하나가 커진다 */
const REMOVE_CHUNK = 100

/** 되풀이 상한. Max Rows가 1000이면 10만 장까지 지운다. 누군가 계속 올리고 있어도 끝나게 한다 */
const MAX_ROUNDS = 100

export type DeleteUserImagesResult =
  | { status: "deleted"; count: number }
  | { status: "failed" }

export async function deleteUserImages(
  admin: SupabaseClient<Database>,
  userId: string,
): Promise<DeleteUserImagesResult> {
  const removed = new Set<string>()

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const paths = await listUserImagePaths(admin, userId)
    if (paths === null) return { status: "failed" }
    // 목록이 비어야 끝난다. 지우는 동안 새로 올라간 사진도 다음 목록에 나와서 같이 지워진다.
    // 마지막 확인 뒤에 올라간 사진은 잡지 못한다. 그래서 탈퇴는 계정을 지운 뒤 이 함수를 한 번 더 부른다
    if (paths.length === 0) return { status: "deleted", count: removed.size }

    // remove는 없는 경로를 건너뛰고 오류를 내지 않는다. 지웠다고 한 경로가 다시 나오면 실제로는 안 지워진 것이다
    const stuck = paths.filter((path) => removed.has(path)).length
    if (stuck > 0) {
      console.error("사진 지우기: 지운 뒤에도 남음", stuck)
      return { status: "failed" }
    }

    for (let i = 0; i < paths.length; i += REMOVE_CHUNK) {
      const { error } = await admin.storage.from(RECOGNITION_BUCKET).remove(paths.slice(i, i + REMOVE_CHUNK))
      if (error) {
        console.error("사진 지우기: 지우기 실패", error.message)
        return { status: "failed" }
      }
    }
    for (const path of paths) removed.add(path)
  }

  console.error("사진 지우기: 되풀이 상한에 걸림", removed.size)
  return { status: "failed" }
}

async function listUserImagePaths(admin: SupabaseClient<Database>, userId: string): Promise<string[] | null> {
  const { data, error } = await admin.rpc("user_image_paths", { p_user_id: userId })
  if (error) {
    console.error("사진 지우기: 경로 목록 실패", error.code, error.message)
    return null
  }
  return data ?? []
}
