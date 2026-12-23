"use client";

import { useEffect } from "react";
import { dropOthersSubscription } from "@/lib/push/browser";

// 앱을 열 때 한 번, 이 기기의 알림 주소가 다른 계정의 것이면 끈다 (NOTI-3).
// 로그인한 사람만 오는 탭 화면의 틀에 둔다. 화면에는 아무것도 그리지 않는다.
export function PushSubscriptionCheck() {
  useEffect(() => {
    void dropOthersSubscription();
  }, []);

  return null;
}
