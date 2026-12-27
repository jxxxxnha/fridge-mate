"use client";

import Link from "next/link";
import { ChevronRight, Refrigerator } from "lucide-react";
import { startDoorOpening } from "@/lib/door-opening";
import { useFirstHome } from "@/lib/first-home";
import { BUTTON_LIFT } from "./door-units";

// 홈 문 아래 가운데의 [냉장고 열기] (DESIGN-4). 문 소품과 달리 화면 크기에 맞춰 줄이지 않는다. 시안 v7부터 + 버튼과 같은 초록이다.
// 화면 바닥 위 24px에서 BUTTON_LIFT(보통 100px)만큼 올린 자리다. 탭 바가 다시 보이는 홈에서도 같은 자리라 덜컹이지 않는다.
// 짧은 화면이라 덜 올렸을 때는 탭 바를 덮지 않게, 탭 바(4rem + 윗줄 1px) 위 16px(+ 버튼과 같은 줄)보다 내려가지 않는다.
// 누르면 문이 열리며 냉장고 안(/fridge)이 보인다 (DESIGN-5, lib/door-opening.ts). 탭 바로 갈 때는 문이 열리지 않는다
export function OpenFridgeButton() {
  const firstHome = useFirstHome();
  return (
    <div className="fixed inset-x-0 bottom-0 z-10 mx-auto w-full max-w-[480px]">
      <Link
        data-open-fridge
        href="/fridge"
        onClick={(event) => {
          // 새 탭으로 열 때(Ctrl·Cmd 누르고 누르기 등)는 이 화면이 그대로라 문을 덮지 않는다
          if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
            startDoorOpening();
          }
        }}
        className="absolute left-1/2 flex h-13 -translate-x-1/2 items-center gap-2 rounded-sm bg-main px-4.5 text-[15px] font-bold whitespace-nowrap text-main-foreground shadow-door active:bg-main/90"
        style={{
          bottom: firstHome
            ? `calc(24px + ${BUTTON_LIFT} + env(safe-area-inset-bottom, 0px))`
            : `calc(max(5rem + 1px, 24px + ${BUTTON_LIFT}) + env(safe-area-inset-bottom, 0px))`,
        }}
      >
        <Refrigerator aria-hidden className="size-4.5" />
        냉장고 열기
        <ChevronRight aria-hidden className="size-4" />
      </Link>
    </div>
  );
}
