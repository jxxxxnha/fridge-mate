"use client";

import { useRouter } from "next/navigation";
import { ChevronLeft, X } from "lucide-react";
import { canGoBackInApp } from "@/components/history-tracker";
import { cn } from "@/lib/utils";

const ICONS = {
  back: { Icon: ChevronLeft, label: "뒤로 가기" },
  close: { Icon: X, label: "닫기" },
} as const;

// 뒤로 가기: 왔던 화면으로 돌아간다.
// 이 앱 안에서 돌아갈 화면이 있는지는 history-tracker.tsx가 판단한다 (예전 브라우저 포함).
// 주소를 직접 쳐서 들어와 돌아갈 기록이 없으면 fallback(기본 /)으로 보낸다.
// 이때 push가 아니라 replace를 써서, fallback 화면에서 다시 뒤로 가기를 눌러도 이 화면으로 맴돌지 않게 한다.
// /는 첫 화면으로 보내므로, 첫 화면이 바뀌어도 여기는 고치지 않아도 된다.
// beforeBack은 나가기 전에 부른다. false를 돌려주면 나가지 않는다 (저장하지 않은 변경을 물을 때. MY-3).
// icon="close"는 모양만 X로 바뀌고 동작은 같다 (등록 흐름의 입구처럼 "닫기"가 자연스러운 화면).
export function BackButton({
  fallback = "/",
  icon = "back",
  beforeBack,
  className,
}: {
  fallback?: string;
  icon?: keyof typeof ICONS;
  beforeBack?: () => boolean;
  /** 사진 위에 얹을 때처럼 자리와 바탕을 바꿀 때 */
  className?: string;
}) {
  const router = useRouter();
  const { Icon, label } = ICONS[icon];

  return (
    <button
      type="button"
      aria-label={label}
      onClick={() => {
        if (beforeBack && !beforeBack()) return;
        if (canGoBackInApp()) router.back();
        else router.replace(fallback);
      }}
      // 손가락으로 누르기 쉬운 최소 크기 44px, 누르면 바로 반응이 보이게 (DESIGN.md 5장)
      className={cn("flex size-11 items-center justify-center rounded-full active:bg-muted", className)}
    >
      <Icon className="size-6" />
    </button>
  );
}
