import Link from "next/link";
import { List, Refrigerator } from "lucide-react";
import { cn } from "cn";

const VIEWS = [
  { view: "scene", href: "/fridge", label: "냉장고", icon: Refrigerator },
  { view: "list", href: "/fridge/list", label: "목록", icon: List },
] as const;

type ViewSwitchProps = { current: (typeof VIEWS)[number]["view"]; className?: string };

// 냉장고 안 장면과 목록을 오가는 [냉장고 | 목록] 버튼 (시안 02, 02-1).
// 두 화면 모두 화면 위에서 9px, 오른쪽에서 16px에 둔다. 눌러서 화면이 바뀌어도 버튼은 제자리에 있다.
// 자리는 쓰는 쪽(fridge-scene.tsx, fridge-screen.tsx)이 정하니 바꿀 때 같이 바꾼다
export function ViewSwitch({ current, className }: ViewSwitchProps) {
  return (
    <div
      role="group"
      aria-label="보기 방식"
      className={cn("flex gap-0.5 rounded-sm border border-line bg-background p-[3px] shadow-switch", className)}
    >
      {VIEWS.map(({ view, href, label, icon: Icon }) => {
        const selected = view === current;
        const shape = "flex h-8.5 items-center gap-[5px] rounded-[4px] px-3 text-[13px]";
        const content = (
          <>
            <Icon aria-hidden className="size-4" />
            {label}
          </>
        );
        if (selected) {
          return (
            <span key={view} aria-current="page" className={cn(shape, "bg-ink font-bold text-background")}>
              {content}
            </span>
          );
        }
        return (
          <Link
            key={view}
            href={href}
            // 보이는 높이는 34px이지만 누르는 곳은 위아래로 6px씩 넓힌다
            className={cn(
              shape,
              "relative font-semibold text-ink-sub outline-none after:absolute after:inset-x-0 after:-inset-y-1.5 focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-ink/5",
            )}
          >
            {content}
          </Link>
        );
      })}
    </div>
  );
}
