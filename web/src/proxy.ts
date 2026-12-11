import type { NextRequest } from "next/server"

import { updateSession } from "@/lib/supabase/proxy"

// 모든 화면 요청 전에 돈다 (Next.js 16에서 middleware 이름이 proxy로 바뀌었다).
// 지금은 로그인 세션만 갱신한다. 로그인 안 한 사용자 돌려보내기는 AUTH-2에서 여기에 더한다.
export async function proxy(request: NextRequest) {
  return updateSession(request)
}

export const config = {
  matcher: [
    // 정적 파일과 이미지에는 돌리지 않는다. 로그인과 상관없고 요청마다 느려지기만 한다.
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|webmanifest)$).*)",
  ],
}
