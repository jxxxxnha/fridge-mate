import type { ReactNode } from "react";
import { BackButton } from "@/components/back-button";
import { cn } from "@/lib/utils";

// 시안을 입힌, 탭 바 없는 화면의 틀 (DESIGN-2, DESIGN-3): 화면 배경, 위쪽 줄(뒤로 또는 닫기 + 제목).
// 바깥 틀((no-tabs)/layout.tsx)이 홈 바 자리를 비워 두므로, 배경이 그 자리까지 이어지게 아래로 늘린다.
export function FlowScreen({
  title,
  icon,
  fallback,
  className,
  children,
}: {
  /** 비우면 뒤로 가기만 남는다 (재료 상세처럼 제목이 본문에 있는 화면) */
  title?: ReactNode;
  icon?: "back" | "close";
  /** 앱 안에서 돌아갈 화면이 없을 때 갈 곳 */
  fallback?: string;
  /** 아래 고정 바가 홈 바 자리를 직접 비우는 화면은 pb-0을 넘긴다 */
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "-mb-[env(safe-area-inset-bottom)] flex flex-1 flex-col bg-screen pb-[env(safe-area-inset-bottom)] text-ink",
        className,
      )}
    >
      <header className="flex h-14 items-center gap-0.5 pr-2 pl-1.5">
        <BackButton icon={icon} fallback={fallback} />
        {title && <h1 className="text-[17px] font-bold">{title}</h1>}
      </header>
      {children}
    </div>
  );
}
