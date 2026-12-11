import { NextResponse, type NextRequest } from "next/server"

import { DEFAULT_AFTER_LOGIN, safeNextPath } from "@/lib/safe-next-path"
import { createClient } from "@/lib/supabase/server"

// 카카오·구글 로그인을 마치고 돌아오는 주소.
// Supabase가 붙여 준 code를 로그인 세션(쿠키)으로 바꾸고, 원래 가려던 화면으로 보낸다.
// 돌아갈 주소는 지금 접속한 주소(origin) 기준이라 localhost, develop, PR 미리보기 주소 어디서든 그 주소로 돌아온다.
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl
  const code = searchParams.get("code")
  const next = safeNextPath(searchParams.get("next"))

  if (code) {
    const supabase = await createClient()
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error) {
      return NextResponse.redirect(new URL(next, origin))
    }
  }

  // 사용자가 카카오·구글 화면에서 취소하면 error=access_denied로 돌아온다.
  // 그 밖에 code가 없거나 바꾸기에 실패하면 모두 실패로 본다.
  const loginUrl = new URL("/login", origin)
  loginUrl.searchParams.set(
    "error",
    searchParams.get("error") === "access_denied" ? "cancelled" : "failed",
  )
  if (next !== DEFAULT_AFTER_LOGIN) {
    loginUrl.searchParams.set("next", next)
  }
  return NextResponse.redirect(loginUrl)
}
