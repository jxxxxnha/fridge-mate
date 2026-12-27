import type { ReactNode } from "react";

// 레시피 넘겨 보기의 틀: 위쪽 줄, 카드 자리, 아래 버튼 줄.
// 높이를 탭 바(4rem)만 남기고 화면에 꼭 맞춘다. 화면 전체는 움직이지 않고 카드 자리만 위아래로 넘어간다.
// 탭 바의 높이(tab-bar.tsx)를 바꾸면 여기도 같이 바꾼다
export function DiscoverFrame({
  action,
  footer,
  children,
}: {
  /** 위쪽 줄 오른쪽의 버튼 */
  action?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex h-[calc(100dvh-4rem-env(safe-area-inset-bottom))] flex-col bg-screen text-ink">
      <header className="flex h-15 shrink-0 items-center justify-between pr-3 pl-5">
        <h1 className="text-[22px] font-extrabold">레시피 넘겨 보기</h1>
        {action}
      </header>
      {children}
      {footer}
    </div>
  );
}
