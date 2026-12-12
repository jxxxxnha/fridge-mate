// 줄인 사진을 사진 보관함(recognition-images)에 바로 올린다 (ADD-3).
// 화면 코드에서만 부른다. Vercel 서버는 4.5MB가 넘는 파일을 받기 어려워서 Next.js 서버를 거치지 않는다 (설계 문서 4장).
// 남의 폴더에 올리는 것은 보관함 규칙(DB-3)이 막는다. 여기서 경로를 맞추는 건 규칙을 통과하기 위해서다.

import { isAuthRetryableFetchError } from "@supabase/supabase-js"

import { getTodayKST } from "@/lib/expiry"
import { createClient } from "@/lib/supabase/client"

export const RECOGNITION_BUCKET = "recognition-images"

export class NotLoggedInError extends Error {
  constructor() {
    super("로그인 필요")
    this.name = "NotLoggedInError"
  }
}

// 경로 규칙: {user_id}/{YYYY-MM-DD}/{임의 이름}.jpg (DB-3)
// 날짜는 한국 시간 기준이다. 보관함은 같은 이름으로 덮어쓸 수 없어서 매번 새 이름을 만든다.
export function buildPhotoPath(userId: string, now: Date = new Date()): string {
  return `${userId}/${getTodayKST(now)}/${crypto.randomUUID()}.jpg`
}

/** 올린 사진의 보관함 안 경로를 돌려준다. 분석 요청(ADD-4)에 이 경로를 넘긴다. */
export async function uploadRecognitionPhoto(photo: Blob): Promise<string> {
  const supabase = createClient()

  // getClaims()는 로그인 토큰을 확인해서 사용자 id를 준다. 만료됐으면 새로 받는다.
  // 토큰을 새로 받거나 서명 확인용 키를 받을 때 인증 서버를 부르므로, 네트워크가 끊기거나 서버가 5xx로 답하면 실패한다.
  // 이건 로그인 문제가 아니라 잠깐의 장애라서 그대로 던져 "올리지 못함" + [다시 시도]로 보낸다.
  const { data, error: authError } = await supabase.auth.getClaims()
  if (isAuthRetryableFetchError(authError)) throw authError
  const userId = data?.claims.sub
  if (authError || !userId) throw new NotLoggedInError()

  const path = buildPhotoPath(userId)
  const { error } = await supabase.storage.from(RECOGNITION_BUCKET).upload(path, photo, {
    contentType: "image/jpeg",
    upsert: false,
  })
  if (error) throw error

  return path
}
