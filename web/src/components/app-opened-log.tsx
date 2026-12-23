"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { trackAppOpened } from "@/lib/app-opened";

// 앱을 연 기록 (LOG-3). 맨 바깥 틀(app/layout.tsx)에 한 번 둔다. 화면에는 아무것도 그리지 않는다.
// 공유받은 레시피 상세처럼 탭이 없는 화면으로 바로 들어와도 센다.
// 로그인 화면에서는 시작하지 않는다. 로그인한 사람만 세고, 로그인한 뒤 다른 화면으로 가면 그때 시작한다.
// 나머지 화면은 로그인하지 않으면 proxy.ts가 로그인 화면으로 보낸다.
// 처리방침(/privacy)은 로그인 없이 열리지만, 로그인하지 않았으면 기록 API가 401로 거절해서 남지 않는다.
export function AppOpenedLog() {
  const isLoginScreen = usePathname() === "/login";
  useEffect(() => {
    if (!isLoginScreen) trackAppOpened();
  }, [isLoginScreen]);
  return null;
}
