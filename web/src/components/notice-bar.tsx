import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** 화면 아래에 잠깐 뜨는 알림의 모양 (시안 v7 ShopAdded). 띄우는 높이는 className으로 정한다 */
export function NoticeBar({
  icon,
  title,
  detail,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  detail?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("pointer-events-none fixed inset-x-0 z-20 mx-auto w-full max-w-[480px] px-4", className)}>
      <div
        role="status"
        className="pointer-events-auto flex min-h-14 items-center gap-3 rounded-sm bg-ink/92 py-2 pr-2 pl-4 text-background shadow-lg"
      >
        {icon}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold break-words break-keep">{title}</p>
          {detail && <p className="text-[12.5px] text-background/80">{detail}</p>}
        </div>
        {action}
      </div>
    </div>
  );
}

export function NoticeButton({ children, ...props }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      className="flex h-11 shrink-0 items-center rounded-sm px-3 text-sm font-bold text-main-tint active:bg-background/20 disabled:opacity-60"
    >
      {children}
    </button>
  );
}
