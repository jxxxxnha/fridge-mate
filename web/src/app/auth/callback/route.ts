import { NextResponse, type NextRequest } from "next/server"

import { hasInviteClaim, invitePath, isInviteRequired } from "@/lib/beta-invite"
import { DEFAULT_AFTER_LOGIN, onboardingPath, safeNextPath } from "@/lib/safe-next-path"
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
    const { data, error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error) {
      // 베타 초대 코드를 넣지 않았으면 코드 입력 화면부터 (BETA-6). 온보딩은 코드를 넣은 뒤에 본다 (invite/actions.ts).
      // 방금 받은 토큰이라 app_metadata의 초대 표시가 DB와 같다
      if (isInviteRequired() && !hasInviteClaim(data.user)) {
        return NextResponse.redirect(new URL(invitePath(next), origin))
      }
      // 온보딩을 마치지 않았으면 온보딩으로 보낸다 (AUTH-3). 원래 가려던 주소를 붙여 보내서, 마치면 거기로 간다.
      // 확인에 실패하면 로그인까지 막지 않고 원래 가려던 화면으로 보낸다. 다음 로그인 때 다시 확인한다
      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("onboarded_at")
        .eq("id", data.user.id)
        .maybeSingle()
      if (profileError) console.error("로그인: 온보딩 여부 확인 실패", profileError)
      if (profile && profile.onboarded_at === null) {
        return NextResponse.redirect(new URL(onboardingPath(next), origin))
      }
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
