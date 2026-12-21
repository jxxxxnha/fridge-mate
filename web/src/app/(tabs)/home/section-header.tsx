import type { ReactNode } from "react";
import Link from "next/link";

// 홈 칸의 제목 줄. 왼쪽에 제목(과 개수), 오른쪽에 [전체 보기]·[더 보기] 같은 이동 버튼.
// 버튼이 없는 칸도 높이를 같게 두어, 불러오는 동안의 모양과 다 불러온 모양이 같은 자리에 온다
export function SectionHeader({
  id,
  title,
  count,
  action,
}: {
  id?: string;
  title: string;
  count?: number;
  action?: ReactNode;
}) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-2">
      <h2 id={id} className="text-base font-semibold">
        {title}
        {count !== undefined && <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">{count}</span>}
      </h2>
      {action}
    </div>
  );
}

// 제목 줄 오른쪽의 이동 버튼. 글자 끝이 아래 카드의 오른쪽 끝과 맞도록 오른쪽 여백만큼 당긴다
export function SectionLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="-mr-3 flex h-11 shrink-0 items-center rounded-lg px-3 text-base text-primary active:bg-muted"
    >
      {children}
    </Link>
  );
}
