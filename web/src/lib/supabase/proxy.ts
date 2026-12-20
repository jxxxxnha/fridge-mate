// 요청마다 로그인 세션을 갱신하는 연결. web/src/proxy.ts에서만 부른다.
// 서버 컴포넌트는 쿠키를 쓸 수 없어서(server.ts 참고), 만료된 로그인 토큰을 새로 받아 쿠키에 쓰는 일은 여기서 한다.
// 이게 없으면 토큰이 만료되는 1시간 뒤부터 로그인이 풀린 것처럼 보인다.

import { createServerClient } from "@supabase/ssr"
import { isAuthRetryableFetchError } from "@supabase/supabase-js"
import { NextResponse, type NextRequest } from "next/server"

import { hasInviteClaim } from "@/lib/beta-invite"

import type { Database } from "./database.types"

export type SessionResult = {
  /** 요청을 그대로 통과시킬 때 돌려줄 응답. 새 토큰 쿠키가 들어 있다 */
  response: NextResponse
  /** 토큰을 검증해서 로그인이 확인됐는지 */
  isLoggedIn: boolean
  /** 인증 서버 일시 장애로 로그인 여부를 알 수 없는지. 이때는 로그아웃으로 보지 않는다 */
  isAuthUnavailable: boolean
  /**
   * 인증 서버에 물어서(getUser) 세션이 아직 살아 있는지 다시 확인한다. 장애로 답을 못 받으면 false.
   * getClaims()는 토큰 서명만 보므로, 다른 기기에서 전체 로그아웃하거나 탈퇴해 세션이 취소돼도 토큰이 만료될 때까지(최대 1시간) 로그인으로 본다.
   * 저장 기능은 getUser()로 확인해서 "로그인 필요"를 띄우니, 로그인 화면에서 돌려보낼 때는 같은 기준으로 다시 본다.
   * 세션이 취소됐다는 답을 받으면 이 브라우저의 로그인 쿠키도 지운다 (FIX-2). 장애로 답을 못 받으면 지우지 않는다.
   * 요청마다 인증 서버를 부르면 느려지므로 꼭 필요한 곳(로그인 화면)에서만 쓴다.
   */
  confirmWithAuthServer: () => Promise<boolean>
  /**
   * 베타 초대 코드를 넣은 사람인지 (BETA-6). 보통은 토큰의 app_metadata만 보고 DB를 읽지 않는다.
   * 토큰에 표시가 없을 때만 profiles.invited_at을 읽는다. 표시는 토큰을 새로 받아야 들어가서,
   * 이 기능이 처음 올라갔을 때 이미 로그인해 있던 사람(마이그레이션이 초대된 것으로 채움)은 최대 1시간 동안 토큰에 표시가 없다.
   * DB에 값이 있으면 토큰을 새로 받아 쿠키에 쓰고(다음 요청부터는 DB를 읽지 않는다) 초대된 것으로 본다.
   * DB를 읽지 못하면 초대되지 않은 것으로 본다. 코드 입력 화면이 DB를 다시 읽고 오류를 보여 준다.
   * 로그인한 사람에게만 부른다.
   */
  isInvited: () => Promise<boolean>
  /**
   * 다른 응답(로그인 화면으로 보내기, 401)으로 바꿀 때 쓴다.
   * 새 토큰 쿠키와 캐시 금지 헤더를 그 응답에 옮겨 붙인다. 빠뜨리면 갱신된 토큰을 잃는다.
   */
  carryTo: <T extends NextResponse>(other: T) => T
}

export async function updateSession(request: NextRequest): Promise<SessionResult> {
  let response = NextResponse.next({ request })
  // Supabase가 쿠키를 쓸 때 주는 캐시 금지 헤더. 처음 쓸 때만 주므로 모아 둔다
  const cacheHeaders: Record<string, string> = {}

  const supabase = createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet, headers) {
          // 새 토큰을 요청 쿠키에도 넣어야 이번 요청의 서버 컴포넌트가 새 토큰을 읽는다.
          for (const { name, value } of cookiesToSet) {
            request.cookies.set(name, value)
          }
          response = NextResponse.next({ request })
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options)
          }
          // 로그인 쿠키가 든 응답을 CDN이 저장해 다른 사용자에게 주지 않게 막는 헤더다.
          Object.assign(cacheHeaders, headers)
          for (const [key, value] of Object.entries(cacheHeaders)) {
            response.headers.set(key, value)
          }
        },
      },
    },
  )

  // createServerClient와 이 줄 사이에 다른 코드를 넣지 않는다.
  // getClaims()가 토큰 서명을 검증하고, 만료됐으면 새로 받아 위 setAll로 쿠키에 쓴다.
  // 쿠키 값을 읽기만 하는 getSession()과 달리 꾸민 쿠키로는 통과하지 못한다 (Supabase 문서 권장).
  const { data, error } = await supabase.auth.getClaims()

  return {
    // 토큰을 새로 받으면(isInvited) setAll이 response를 바꾼다. 늘 마지막 것을 돌려주게 getter로 둔다
    get response() {
      return response
    },
    isLoggedIn: Boolean(data?.claims),
    isAuthUnavailable: isAuthRetryableFetchError(error),
    async confirmWithAuthServer() {
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser()
      // 취소된 세션의 쿠키가 남으면, 로그인 화면을 본 뒤에도 다른 화면은 토큰 서명만 보고 로그인한 사람으로 본다.
      // - 다른 기기에서 로그아웃(session_not_found): auth-js가 getUser 안에서 쿠키를 지운다
      // - 계정이 지워짐(user_not_found, 다른 기기에서 탈퇴): auth-js가 지우지 않아서 여기서 지운다. 탈퇴 화면과 같은 방법이다 (my/withdraw/actions.ts)
      // 인증 서버 장애일 때는 지우지 않는다. 잠깐 끊긴 것만으로 로그아웃되면 안 된다
      if (userError?.code === "user_not_found") {
        // local은 Supabase 서버에 묻기 전에 쿠키부터 지운다. 계정이 없어 서버가 거절해도 오류로 보지 않는다
        const { error: signOutError } = await supabase.auth.signOut({ scope: "local" })
        if (signOutError) console.error("proxy: 지워진 계정의 로그인 쿠키 지우기 실패", signOutError.status)
      }
      return user !== null
    },
    async isInvited() {
      if (hasInviteClaim(data?.claims)) return true
      const userId = data?.claims?.sub
      if (!userId) return false
      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("invited_at")
        .eq("id", userId)
        .maybeSingle()
      if (profileError) {
        console.error("proxy: 초대 여부 확인 실패", profileError.code)
        return false
      }
      if (!profile?.invited_at) return false
      const { error: refreshError } = await supabase.auth.refreshSession()
      if (refreshError) console.error("proxy: 초대 표시를 넣으려고 토큰을 새로 받기 실패", refreshError.status)
      return true
    },
    carryTo(other) {
      for (const cookie of response.cookies.getAll()) {
        other.cookies.set(cookie)
      }
      for (const [key, value] of Object.entries(cacheHeaders)) {
        other.headers.set(key, value)
      }
      return other
    },
  }
}
