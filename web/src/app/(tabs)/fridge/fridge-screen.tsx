import type { ReactNode } from "react";
import { ShoppingButton } from "./shopping-button";
import { ViewSwitch } from "./view-switch";

// 내 냉장고 목록 화면의 틀 (DESIGN-3 시안 02-1): 화면 배경, [장보기], [냉장고 | 실온 | 목록].
// 온보딩을 확인하는 동안(fridge-shell.tsx)과 목록(list/page.tsx)이 같이 써서, 화면이 바뀔 때 덜컹이지 않는다.
// 탭 바(tab-bar.tsx)가 맨 아래에 비워 두는 공간까지 배경이 이어지게 그 높이만큼 아래로 늘린다.
// 그 공간의 높이를 바꾸면 여기도 같이 바꾼다.
export function FridgeScreen({ children }: { children: ReactNode }) {
  return (
    <div className="-mb-[calc(8.5rem+env(safe-area-inset-bottom))] flex flex-1 flex-col bg-screen pb-[calc(8.5rem+env(safe-area-inset-bottom))] text-ink">
      <header className="flex h-15 items-center justify-between px-4">
        {/* 아래 탭 바에 "내 냉장고"가 켜져 있어서 제목은 화면 읽기 프로그램에만 알린다 */}
        <h1 className="sr-only">내 냉장고</h1>
        <ShoppingButton from="list" />
        <ViewSwitch current="list" />
      </header>
      {children}
    </div>
  );
}
