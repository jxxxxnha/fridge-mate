"use client";

import { useRouter } from "next/navigation";
import { ChevronLeft, X } from "lucide-react";

const ICONS = {
  back: { Icon: ChevronLeft, label: "뒤로 가기" },
  close: { Icon: X, label: "닫기" },
} as const;

// 이 앱 안에서 돌아갈 화면이 있는지.
// history.length는 앞으로 가기 기록과 다른 사이트 기록까지 세서 쓰지 않는다.
// Navigation API의 canGoBack은 지금 위치보다 앞에 우리 앱 기록이 있을 때만 true다.
// TypeScript 기본 타입에 아직 없어서 필요한 칸만 적는다.
// 지원하지 않는 예전 브라우저(Safari 26.1, Firefox 146 이하)는 history.length로 대신한다.
function canGoBackInApp() {
  const { navigation } = window as Window & {
    navigation?: { canGoBack: boolean };
  };
  if (navigation) return navigation.canGoBack;
  return window.history.length > 1;
}

// 뒤로 가기: 왔던 화면으로 돌아간다.
// 주소를 직접 쳐서 들어와 돌아갈 기록이 없으면 fallback(기본 /)으로 보낸다.
// 이때 push가 아니라 replace를 써서, fallback 화면에서 다시 뒤로 가기를 눌러도 이 화면으로 맴돌지 않게 한다.
// /는 첫 화면으로 보내므로, 첫 화면이 바뀌어도 여기는 고치지 않아도 된다.
// icon="close"는 모양만 X로 바뀌고 동작은 같다 (등록 흐름의 입구처럼 "닫기"가 자연스러운 화면).
export function BackButton({
  fallback = "/",
  icon = "back",
}: {
  fallback?: string;
  icon?: keyof typeof ICONS;
}) {
  const router = useRouter();
  const { Icon, label } = ICONS[icon];

  return (
    <button
      type="button"
      aria-label={label}
      onClick={() => {
        if (canGoBackInApp()) router.back();
        else router.replace(fallback);
      }}
      // 손가락으로 누르기 쉬운 최소 크기 44px
      className="flex size-11 items-center justify-center"
    >
      <Icon className="size-6" />
    </button>
  );
}
