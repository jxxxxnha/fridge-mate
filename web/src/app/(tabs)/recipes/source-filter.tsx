import Link from "next/link";
import { cn } from "cn";
import type { RecipesSource } from "@/lib/recipe-ingredient-filter";

const SHAPE = "flex h-8.5 items-center rounded-sm border px-3.5 text-[13px] font-bold whitespace-nowrap";

// 추천 목록의 출처 필터 [추천 | SNS 레시피] (시안 03). 하나만 켜지고, 켠 것은 초록 바탕에 흰 글자다.
// 높이는 34px이고 누르는 곳만 위아래로 5px씩 넓혀 44px이다.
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
    { label: "추천", href: allHref, selected: !current },
    { label: "SNS 레시피", href: snsHref, selected: current === "sns" },
  ];
  return (
    <div role="group" aria-label="레시피 출처" className="flex gap-2 px-5 pt-1 pb-3">
      {options.map(({ label, href, selected }) => selected ? (
        <span key={label} aria-current="true" className={cn(SHAPE, "border-main bg-main text-main-foreground")}>
          {label}
        </span>
      ) : (
        <Link
          key={label}
          href={href}
          className={cn(
            SHAPE,
            "relative border-line-strong bg-background text-ink outline-none before:absolute before:-inset-x-px before:-inset-y-1.5 focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-muted",
          )}
        >
          {label}
        </Link>
      ))}
    </div>
  );
}
