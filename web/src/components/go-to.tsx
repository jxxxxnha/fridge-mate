"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * 보이면 바로 다른 화면으로 보낸다. 지금 주소는 방문 기록에 남기지 않는다.
 * 탭 화면의 layout에서는 redirect() 대신 쓴다. Next.js는 떠난 화면을 숨겨 두는데(Activity), redirect()로 떠난 화면은
 * 보내던 것을 기억하고 있다가 다시 열 때 한 번 더 보낸다. 그래서 온보딩을 마치고 홈을 눌러도 레시피 넘겨 보기가 나왔다.
 */
export function GoTo({ href }: { href: string }) {
  const router = useRouter();
  useEffect(() => router.replace(href), [router, href]);
  return null;
}
