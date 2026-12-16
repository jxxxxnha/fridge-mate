// 줄인 사진을 사진 보관함(recognition-images)에 바로 올린다 (ADD-3).
// 화면 코드에서만 부른다. Vercel 서버는 4.5MB가 넘는 파일을 받기 어려워서 Next.js 서버를 거치지 않는다 (설계 문서 4장).
// 남의 폴더에 올리는 것과 사진 보관에 동의하지 않은 사람이 올리는 것은 보관함 규칙(DB-3, PRIV-2)이 막는다.
// 여기서 경로를 맞추는 건 규칙을 통과하기 위해서다.

import { isAuthRetryableFetchError, StorageApiError } from "@supabase/supabase-js"

import { buildPhotoPath, RECOGNITION_BUCKET } from "@/lib/photo-path"
import { createClient } from "@/lib/supabase/client"

export class NotLoggedInError extends Error {
  constructor() {
    super("로그인 필요")
    this.name = "NotLoggedInError"
  }
}

/**
 * 사진 보관에 동의하지 않아서 보관함 규칙이 올리기를 거절함 (PRIV-2 마이그레이션 20261216120000).
 * 화면은 동의 화면으로 보낸다
 */
export class ConsentRequiredError extends Error {
  constructor() {
    super("사진 보관 동의 필요")
    this.name = "ConsentRequiredError"
  }
}

// Storage가 "접근 거절"로 답했는지. 보관함 규칙(RLS)에 막혀도, 로그인 토큰이 거절돼도(서명 틀림, 서버 기준 만료)
// 똑같이 HTTP 400 + 본문 statusCode "403"으로 온다 (버전에 따라 HTTP 403). 그래서 이것만으로는 동의 문제인지 모른다
function isAccessDenied(error: unknown): boolean {
  return error instanceof StorageApiError && (error.status === 403 || error.statusCode === "403")
}

// 접근 거절을 받았을 때, 정말 동의하지 않아서인지 본인 profiles 행을 읽어 확인한다.
// 동의하지 않은 것이 확인될 때만 true. 동의했거나 읽지 못하면(토큰 문제 등) false로 보고 원래 오류를 그대로 던진다.
// 동의한 사람을 동의 화면으로 보내면 동의 화면이 곧바로 사진 화면으로 돌려보내서, 찍은 사진만 사라지고 오류도 안 보이기 때문이다
async function isConsentMissing(supabase: ReturnType<typeof createClient>, userId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("profiles")
    .select("image_consent_at")
    .eq("id", userId)
    .maybeSingle()
  if (error || !data) return false
  return data.image_consent_at === null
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
  if (isAccessDenied(error) && (await isConsentMissing(supabase, userId))) {
    throw new ConsentRequiredError()
  }
  // 그 밖의 거절과 실패는 "올리지 못함" + [다시 시도]로 보낸다
  if (error) throw error

  return path
}
