import { NextResponse, type NextRequest } from "next/server"

import { DEFAULT_AFTER_LOGIN } from "@/lib/safe-next-path"
import { updateSession } from "@/lib/supabase/proxy"

// 모든 화면·API 요청 전에 돈다 (Next.js 16에서 middleware 이름이 proxy로 바뀌었다).
// 1. 로그인 세션을 갱신한다 (AUTH-1)
// 2. 로그인하지 않은 사용자를 막는다 (AUTH-2)
//    - 화면: /login?next={원래 주소}로 보낸다. 로그인하면 next로 돌아간다
//    - API(/api/...): 401로 거절한다
// 공개 주소만 목록으로 두고 나머지는 모두 막는다. 새 화면과 API를 만들면 따로 할 일 없이 막힌다.

/** 로그인하지 않아도 들어올 수 있는 주소. 이 아래 주소도 포함한다 */
const PUBLIC_PATHS = ["/login", "/auth/callback"]

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`))
}

export async function proxy(request: NextRequest) {
  const session = await updateSession(request)
  const { pathname, search } = request.nextUrl

  // 이미 로그인한 사용자가 로그인 화면에 오면 냉장고로 보낸다
  if (session.isLoggedIn) {
    if (pathname === "/login") {
      return session.carryTo(NextResponse.redirect(new URL(DEFAULT_AFTER_LOGIN, request.url)))
    }
    return session.response
  }

  // 인증 서버가 잠깐 응답하지 않으면 로그인 여부를 모른다. 로그인 화면으로 보내지 않고 그대로 통과시킨다.
  // 화면과 API가 각자 다시 확인하고, 이때는 "오류"로 보여 준다 (분석·저장 API와 같은 기준)
  if (session.isAuthUnavailable || isPublicPath(pathname)) {
    return session.response
  }

  if (pathname === "/api" || pathname.startsWith("/api/")) {
    // 본문은 두 양식을 합쳤다. 분석·저장 화면은 reason을, 추천은 error를 읽는다 (설계 문서 6-5)
    return session.carryTo(
      NextResponse.json(
        { ok: false, reason: "not_logged_in", error: "로그인 필요" },
        { status: 401, headers: { "Cache-Control": "private, no-store" } },
      ),
    )
  }

  // 화면을 여는 요청(GET)만 로그인 화면으로 보낸다.
  // 저장 버튼 같은 Server Action은 그 화면 주소로 POST가 오는데, 여기서 다른 화면으로 보내면 폼이 응답을 읽지 못해 알 수 없는 오류가 뜬다.
  // 그래서 통과시키고, 각 Server Action이 직접 로그인을 확인해 "로그인 필요"를 돌려준다 (add/manual/actions.ts)
  if (request.method !== "GET" && request.method !== "HEAD") {
    return session.response
  }

  const loginUrl = new URL("/login", request.url)
  // 첫 화면(/)은 어차피 냉장고로 가니 next를 붙이지 않는다
  if (pathname !== "/") {
    loginUrl.searchParams.set("next", `${pathname}${search}`)
  }
  return session.carryTo(NextResponse.redirect(loginUrl))
}

export const config = {
  matcher: [
    // 정적 파일과 이미지에는 돌리지 않는다. 로그인과 상관없고 요청마다 느려지기만 한다.
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|webmanifest)$).*)",
  ],
}
