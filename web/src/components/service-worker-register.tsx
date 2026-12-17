"use client";

import { useEffect } from "react";

// 서비스 워커(public/sw.js)를 등록한다 (NOTI-2). 루트 레이아웃에 한 번 두고, 화면에는 아무것도 그리지 않는다.
// 서비스 워커가 없는 브라우저(일부 앱 안 브라우저 등)에서는 건너뛴다.
// 등록에 실패해도 알림만 못 받을 뿐 앱은 그대로 쓸 수 있어서 기록만 남긴다.
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      // updateViaCache: 브라우저에 저장된 옛 파일을 쓰지 않고 늘 서버의 파일과 비교한다.
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .catch((error) => {
        console.error("[service-worker] 등록 실패", error);
      });
  }, []);

  return null;
}
