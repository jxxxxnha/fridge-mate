"use client";

import { useEffect } from "react";
import { trackAppOpened } from "@/lib/app-opened";

// 앱을 연 기록 (LOG-3). 탭 화면의 틀에 한 번 둔다. 화면에는 아무것도 그리지 않는다.
export function AppOpenedLog() {
  useEffect(trackAppOpened, []);
  return null;
}
