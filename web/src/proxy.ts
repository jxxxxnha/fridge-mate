import { NextResponse, type NextRequest } from "next/server"

import { inviteGate, invitePath, isInviteRequired } from "@/lib/beta-invite"
import { safeNextPath } from "@/lib/safe-next-path"
import { updateSession } from "@/lib/supabase/proxy"

// 모든 화면·API 요청 전에 돈다 (Next.js 16에서 middleware 이름이 proxy로 바뀌었다).
// 1. 로그인 세션을 갱신한다 (AUTH-1)
// 2. 로그인하지 않은 사용자를 막는다 (AUTH-2)
//    - 화면: /login?next={원래 주소}로 보낸다. 로그인하면 next로 돌아간다
//    - API(/api/...): 401로 거절한다
// 3. 로그인했지만 베타 초대 코드를 넣지 않은 사용자를 막는다 (BETA-6). 환경 변수 BETA_INVITE_REQUIRED=false면 끈다
//    - 화면: /invite?next={원래 주소}로 보낸다. 코드를 넣으면 next로 돌아간다
//    - API(/api/...): 403으로 거절한다
//    로그인 토큰의 표시만 보고 DB는 읽지 않는다. 표시가 없을 때만 DB를 한 번 본다 (lib/supabase/proxy.ts의 isInvited)
// 공개 주소만 목록으로 두고 나머지는 모두 막는다. 새 화면과 API를 만들면 따로 할 일 없이 막힌다.
// Server Action은 막지 않는다 (아래 GET 확인 참고). 새 Server Action은 액션 안에서 getUser()로 직접 확인한다.

/** 로그인하지 않아도 들어올 수 있는 주소. 이 아래 주소도 포함한다. 처리방침은 가입 전에 읽어야 한다 (PRIV-3) */
const PUBLIC_PATHS = ["/login", "/auth/callback", "/privacy"]

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`))
}

export async function proxy(request: NextRequest) {
  // Supabase 예약 작업은 로그인 쿠키가 없다. 발송 주소 안에서 CRON_SECRET을 검사한다.
  if (request.nextUrl.pathname === "/api/notifications/send") return NextResponse.next()
  const session = await updateSession(request)
  const { pathname, search } = request.nextUrl

  if (session.isLoggedIn) {
    // 이미 로그인한 사용자가 로그인 화면에 오면 next 주소로 보낸다. next가 없거나 바깥 주소면 냉장고로 간다.
    // 다른 탭에서 로그인한 뒤 이 탭을 새로고침하면 원래 가려던 화면으로 간다.
    // 단, 인증 서버에 다시 물어서 세션이 살아 있을 때만 보낸다. 세션이 취소됐는데 토큰만 남아 있으면
    // 저장할 때 "로그인 필요"가 뜨고, [로그인]을 눌러도 여기서 돌려보내져 다시 로그인할 길이 없어진다.
    // 확인이 안 되면(취소된 세션, 인증 서버 장애) 로그인 화면을 그대로 보여 준다.
    // 취소된 세션이면 확인하면서 낡은 로그인 쿠키도 지운다 (FIX-2). 아래 inviteCheck는 /login을 막지 않고 그 응답을 그대로 돌려준다
    if (pathname === "/login" && (await session.confirmWithAuthServer())) {
      const next = safeNextPath(request.nextUrl.searchParams.get("next"))
      return session.carryTo(NextResponse.redirect(new URL(next, request.url)))
    }
    return inviteCheck(request, session)
  }

  // 인증 서버가 잠깐 응답하지 않으면 로그인 여부를 모른다. 로그인 화면으로 보내지 않고 그대로 통과시킨다.
  // 데이터를 다루는 곳은 각자 getUser()로 다시 확인한다. 장애를 따로 가려 "오류"로 보여 주는 곳은
  // 분석·저장 API와 확인 화면이고, 나머지(레시피 추천·상세, 직접 입력 저장)는 "로그인 필요"로 보일 수 있다.
  // 로그인을 확인하지 않는 화면(마이페이지 등)은 그대로 보인다. 마이페이지의 로그아웃을 누르면 "로그아웃 실패"가 보인다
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

async function inviteCheck(request: NextRequest, session: Awaited<ReturnType<typeof updateSession>>) {
  const { pathname, search } = request.nextUrl
  const required = isInviteRequired()
  // 토큰에 표시가 없을 때만 DB를 읽으므로, 막지 않아도 되는 요청이면 묻지 않는다
  const gate = inviteGate({ pathname, method: request.method, invited: false, required })
  if (gate === "pass") return session.response
  if (await session.isInvited()) return session.response

  if (gate === "forbidden") {
    return session.carryTo(
      NextResponse.json(
        { ok: false, reason: "not_invited", error: "초대 코드 필요" },
        { status: 403, headers: { "Cache-Control": "private, no-store" } },
      ),
    )
  }
  // 첫 화면(/)은 어차피 냉장고로 가니 next를 붙이지 않는다
  const next = pathname === "/" ? safeNextPath(null) : safeNextPath(`${pathname}${search}`)
  return session.carryTo(NextResponse.redirect(new URL(invitePath(next), request.url)))
}

export const config = {
  matcher: [
    // 정적 파일과 이미지에는 돌리지 않는다. 로그인과 상관없고 요청마다 느려지기만 한다.
    // 서비스 워커(sw.js)는 로그인 화면으로 돌려보내면 브라우저가 등록을 거절하므로 꼭 빼 둔다 (NOTI-2).
    // .js 전체가 아니라 이 파일 하나만 뺀다.
    "/((?!_next/static|_next/image|favicon.ico|sw\\.js$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|webmanifest)$).*)",
  ],
}
