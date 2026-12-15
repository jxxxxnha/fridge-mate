// 관리용 연결
// 비밀 열쇠(SUPABASE_SECRET_KEY)를 써서 RLS를 건너뛴다. 모든 사용자의 데이터를 읽고 쓸 수 있다.
//
// 꼭 필요할 때만 쓴다. 대부분은 서버용 연결(server.ts)로 충분하다.
// 이걸로 사용자 데이터를 다룰 때는 코드에서 user_id 조건을 직접 건다. RLS가 대신 막아 주지 않는다.
//
// 아래 "server-only" 때문에 화면 코드("use client" 파일)에서 불러오면 빌드가 실패한다.
// 비밀 열쇠가 브라우저로 새어 나가지 않게 막는 장치이니 지우지 않는다.

import "server-only"

import { createClient } from "@supabase/supabase-js"

import type { Database } from "./database.types"

export function createAdminClient() {
  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    {
      // 사용자 로그인 세션을 저장하거나 갱신하지 않는다. 요청마다 새로 만들어 쓴다.
      auth: { persistSession: false, autoRefreshToken: false },
    },
  )
}
