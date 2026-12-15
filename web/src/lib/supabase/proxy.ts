// 요청마다 로그인 세션을 갱신하는 연결. web/src/proxy.ts에서만 부른다.
// 서버 컴포넌트는 쿠키를 쓸 수 없어서(server.ts 참고), 만료된 로그인 토큰을 새로 받아 쿠키에 쓰는 일은 여기서 한다.
// 이게 없으면 토큰이 만료되는 1시간 뒤부터 로그인이 풀린 것처럼 보인다.

import { createServerClient } from "@supabase/ssr"
import { isAuthRetryableFetchError } from "@supabase/supabase-js"
import { NextResponse, type NextRequest } from "next/server"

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
   * getClaims()는 토큰 서명만 보므로, 다른 기기에서 전체 로그아웃해 세션이 취소돼도 토큰이 만료될 때까지(최대 1시간) 로그인으로 본다.
   * 저장 기능은 getUser()로 확인해서 "로그인 필요"를 띄우니, 로그인 화면에서 돌려보낼 때는 같은 기준으로 다시 본다.
   * 요청마다 인증 서버를 부르면 느려지므로 꼭 필요한 곳(로그인 화면)에서만 쓴다.
   */
  confirmWithAuthServer: () => Promise<boolean>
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
    response,
    isLoggedIn: Boolean(data?.claims),
    isAuthUnavailable: isAuthRetryableFetchError(error),
    async confirmWithAuthServer() {
      const {
        data: { user },
      } = await supabase.auth.getUser()
      return user !== null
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
