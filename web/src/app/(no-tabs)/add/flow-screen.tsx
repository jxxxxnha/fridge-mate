import type { ReactNode } from "react";
import { BackButton } from "@/components/back-button";

// 등록 흐름 화면의 틀 (DESIGN-2 시안): 화면 배경, 위쪽 줄(뒤로 또는 닫기 + 제목).
// 바깥 틀((no-tabs)/layout.tsx)이 홈 바 자리를 비워 두므로, 배경이 그 자리까지 이어지게 아래로 늘린다.
export function FlowScreen({
  title,
  icon,
  fallback,
  children,
}: {
  title: ReactNode;
  icon?: "back" | "close";
  /** 앱 안에서 돌아갈 화면이 없을 때 갈 곳 */
  fallback?: string;
  children: ReactNode;
}) {
  return (
    <div className="-mb-[env(safe-area-inset-bottom)] flex flex-1 flex-col bg-screen pb-[env(safe-area-inset-bottom)] text-ink">
      <header className="flex h-14 items-center gap-0.5 pr-2 pl-1.5">
        <BackButton icon={icon} fallback={fallback} />
        <h1 className="text-[17px] font-bold">{title}</h1>
      </header>
      {children}
    </div>
  );
}
