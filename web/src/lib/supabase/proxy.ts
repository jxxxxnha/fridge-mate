// 요청마다 로그인 세션을 갱신하는 연결. web/src/proxy.ts에서만 부른다.
// 서버 컴포넌트는 쿠키를 쓸 수 없어서(server.ts 참고), 만료된 로그인 토큰을 새로 받아 쿠키에 쓰는 일은 여기서 한다.
// 이게 없으면 토큰이 만료되는 1시간 뒤부터 로그인이 풀린 것처럼 보인다.

import { createServerClient } from "@supabase/ssr"
import { NextResponse, type NextRequest } from "next/server"

import type { Database } from "./database.types"

export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request })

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
          for (const [key, value] of Object.entries(headers)) {
            response.headers.set(key, value)
          }
        },
      },
    },
  )

  // createServerClient와 이 줄 사이에 다른 코드를 넣지 않는다.
  // getClaims()가 토큰을 확인하고, 만료됐으면 새로 받아 위 setAll로 쿠키에 쓴다.
  // AUTH-2에서 로그인 안 한 사용자를 돌려보낼 때 여기서 나온 claims를 쓴다.
  await supabase.auth.getClaims()

  return response
}
