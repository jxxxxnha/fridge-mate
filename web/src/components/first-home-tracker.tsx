"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { endFirstHome, isLeavingHome } from "@/lib/first-home";

// 홈에서 다른 화면으로 가면 "앱을 열고 처음 보는 홈"을 끝낸다 (lib/first-home.ts).
// 탭이 없는 화면(재료 등록, 레시피 상세 등)으로 가도 알아야 해서 맨 바깥 틀(app/layout.tsx)에 한 번 둔다. 화면에는 아무것도 그리지 않는다.
export function FirstHomeTracker() {
  const pathname = usePathname();
  const previous = useRef<string | null>(null);

  useEffect(() => {
    // 개발 모드에서 같은 주소로 두 번 불려도 previous가 같아서 끝내지 않는다
    if (isLeavingHome(previous.current, pathname)) endFirstHome();
    previous.current = pathname;
  }, [pathname]);

  return null;
}
