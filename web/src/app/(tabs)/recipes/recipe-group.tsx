"use client";

import { useId, useRef, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { cn } from "cn";
import { buttonVariants } from "@/components/ui/button";
import type { RecipeEntry } from "@/lib/event-log";
import type { DisplayRecipe } from "@/lib/recipe-recommendation-data";
import { RecipeCard } from "./recipe-card";

// 이름이 있는 묶음 하나. 재료 상세에서 연 목록의 두 묶음(추천 레시피, 재료가 더 필요한 레시피)과 검색 결과에 쓴다.
// pageSize를 주면 그만큼만 먼저 보여 주고 [더 보기]를 누를 때마다 그만큼 더 연다.
// 연 개수는 방문 기록(history.state)에 적는다. 뒤로 오면 그대로이고, 목록을 새로 열면 처음 개수부터 보인다.
// Next.js가 화면을 숨겨 두고 상태를 남기므로(Activity) useState만 쓰면 새로 열어도 전에 연 개수가 남는다
const SHOWN_KEY = "recipesShown";
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** 지금 방문 기록에 적어 둔 연 개수. 새로 연 목록이면 null */
function readShown(): number | null {
  const saved: unknown = window.history.state?.[SHOWN_KEY];
  return typeof saved === "number" ? saved : null;
}

function writeShown(shown: number) {
  window.history.replaceState({ ...window.history.state, [SHOWN_KEY]: shown }, "");
  listeners.forEach((listener) => listener());
}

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
  const shown = useSyncExternalStore(subscribe, readShown, () => null) ?? pageSize ?? 0;
  const visible = pageSize === undefined ? recipes : recipes.slice(0, shown);

  const showMore = (count: number) => {
    flushSync(() => writeShown(shown + count));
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
