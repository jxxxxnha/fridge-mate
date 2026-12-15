// 브라우저용 연결
// 화면 코드("use client" 파일)에서 Supabase를 바로 부를 때 쓴다. 예: 사진 올리기
// 공개 열쇠를 써서 RLS가 그대로 걸린다. 로그인한 사용자 본인의 데이터만 다룰 수 있다.

import { createBrowserClient } from "@supabase/ssr"

import type { Database } from "./database.types"

export function createClient() {
  return createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  )
}
