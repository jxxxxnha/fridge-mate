// 서버용 연결
// 서버 컴포넌트, 서버 함수(Server Action), Route Handler에서 쓴다. 서버 코드는 기본으로 이걸 쓴다.
// 공개 열쇠와 로그인 쿠키를 써서, 로그인한 사용자 권한으로 부른다. RLS가 그대로 걸린다.

import "server-only"

import { createServerClient } from "@supabase/ssr"
import { cookies } from "next/headers"

import type { Database } from "./database.types"

// Next.js 16에서는 cookies()가 비동기라서 이 함수도 await로 불러야 한다.
// 예: const supabase = await createClient()
export async function createClient() {
  const cookieStore = await cookies()

  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            for (const { name, value, options } of cookiesToSet) {
              cookieStore.set(name, value, options)
            }
          } catch {
            // 서버 컴포넌트에서는 쿠키를 쓸 수 없어서 여기로 온다.
            // 로그인 세션 갱신은 AUTH-1에서 proxy로 처리하므로 여기서는 무시한다.
          }
        },
      },
    },
  )
}
