import Link from "next/link";
import { ShoppingCart } from "lucide-react";
import { cn } from "cn";
import { shoppingPath, type ShoppingOrigin } from "@/lib/shopping-path";

// 내 냉장고 왼쪽 위의 [장보기] (시안 v7 02, 02-1, 02-4). 오른쪽 위 [냉장고 | 실온 | 목록](view-switch.tsx)과 같은 모양, 같은 높이다.
// 자리는 쓰는 쪽(fridge-scene.tsx, fridge-screen.tsx)이 정한다. 장보기에서 뒤로 가면 누른 화면으로 돌아온다
export function ShoppingButton({ from, className }: { from: ShoppingOrigin; className?: string }) {
  return (
    <Link
      href={shoppingPath(from)}
      // 보이는 높이는 42px이지만 누르는 곳은 위아래로 1px씩 넓힌다
      className={cn(
        "relative flex h-10.5 items-center gap-1.5 rounded-sm border border-line bg-background px-3 text-[13px] font-bold whitespace-nowrap text-ink shadow-switch outline-none after:absolute after:inset-x-0 after:-inset-y-px focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-muted",
        className,
      )}
    >
      <ShoppingCart aria-hidden className="size-4.5" />
      장보기
    </Link>
  );
}
