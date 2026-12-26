"use client";

import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { cn } from "cn";
import { buttonVariants } from "@/components/ui/button";
import type { RecipeEntry } from "@/lib/event-log";
import type { DisplayRecipe } from "@/lib/recipe-recommendation-data";
import { RecipeCard } from "./recipe-card";

// 재료 상세에서 연 목록의 묶음 하나 (추천 레시피, 재료가 더 필요한 레시피).
// pageSize를 주면 그만큼만 먼저 보여 주고 [더 보기]를 누를 때마다 그만큼 더 연다.
// 연 개수는 이 화면에만 둔다. 레시피 상세에 갔다가 뒤로 와도 Next.js가 화면을 남겨 두어 그대로다 (Activity)
export function RecipeGroup({
  title,
  recipes,
  entry,
  pageSize,
}: {
  title: string;
  recipes: DisplayRecipe[];
  entry: RecipeEntry;
  pageSize?: number;
}) {
  const headingId = useId();
  const list = useRef<HTMLUListElement>(null);
  const [shown, setShown] = useState(pageSize ?? 0);
  const visible = pageSize === undefined ? recipes : recipes.slice(0, shown);

  const showMore = (count: number) => {
    flushSync(() => setShown(shown + count));
    // 버튼이 새 카드 아래로 밀리거나 사라지므로, 키보드 초점은 새로 나온 첫 카드로 옮긴다
    list.current?.children[shown]?.querySelector("a")?.focus({ preventScroll: true });
  };

  return (
    <section aria-labelledby={headingId} className="px-5 pt-1 pb-5">
      <h2 id={headingId} className="pb-2 text-[15px] font-bold">
        {title} <span className="font-semibold text-ink-sub tabular-nums">{recipes.length}</span>
      </h2>
      <ul ref={list} className="flex flex-col gap-2.5">
        {visible.map((recipe) => (
          <li key={recipe.recipe_id}>
            <RecipeCard recipe={recipe} entry={entry} />
          </li>
        ))}
      </ul>
      {pageSize !== undefined && shown < recipes.length && (
        <button
          type="button"
          onClick={() => showMore(pageSize)}
          className={cn(buttonVariants({ variant: "sub", size: "cta" }), "mt-2.5 h-11 w-full")}
        >
          더 보기
        </button>
      )}
    </section>
  );
}
