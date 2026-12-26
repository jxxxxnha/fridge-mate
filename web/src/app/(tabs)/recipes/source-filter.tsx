import Link from "next/link";
import { cn } from "cn";
import type { RecipesSource } from "@/lib/recipe-ingredient-filter";

const SHAPE = "flex h-11 min-w-16 items-center justify-center rounded-sm border px-4 text-[15px]";

// 추천 목록의 출처 필터 [전체 | SNS]. 고른 것은 입력 화면의 고르는 버튼(form-styles.ts의 CHOICE)과 같은 색이다.
// 주소는 쓰는 쪽(page.tsx)이 정한다. 고른 재료는 그대로 두고 출처만 바꾼다
export function SourceFilter({
  current,
  allHref,
  snsHref,
}: {
  current: RecipesSource | undefined;
  allHref: string;
  snsHref: string;
}) {
  const options = [
    { label: "전체", href: allHref, selected: !current },
    { label: "SNS", href: snsHref, selected: current === "sns" },
  ];
  return (
    <div role="group" aria-label="레시피 출처" className="flex gap-2 px-5 pt-2 pb-3">
      {options.map(({ label, href, selected }) => selected ? (
        <span key={label} aria-current="true" className={cn(SHAPE, "border-main bg-main-tint font-bold text-ink")}>
          {label}
        </span>
      ) : (
        <Link
          key={label}
          href={href}
          className={cn(
            SHAPE,
            "border-line-strong bg-background font-semibold text-ink-sub outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-muted",
          )}
        >
          {label}
        </Link>
      ))}
    </div>
  );
}
