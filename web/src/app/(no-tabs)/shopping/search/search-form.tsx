"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { LABEL } from "@/components/form-styles";
import { canGoBackInApp } from "@/components/history-tracker";
import {
  IngredientSearch,
  type DictionaryAlias,
  type DictionaryIngredient,
  type SelectedIngredient,
} from "@/components/ingredient/ingredient-search";
import { searchIngredients } from "@/components/ingredient/search-ingredients";
import { Button } from "@/components/ui/button";
import { addToShoppingList, type ShoppingListResult } from "@/lib/shopping-list-actions";
import { shoppingPath, shoppingSearchPath, type ShoppingOrigin } from "@/lib/shopping-path";
import { cn } from "@/lib/utils";

const FOCUS = "outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

export function SearchForm({
  ingredients,
  aliases,
  listedIds,
  frequent,
  from,
}: {
  ingredients: readonly DictionaryIngredient[];
  aliases: readonly DictionaryAlias[];
  /** 이미 장보기 목록에 담은 재료 */
  listedIds: readonly number[];
  frequent: readonly SelectedIngredient[];
  from: ShoppingOrigin;
}) {
  const router = useRouter();
  const [picked, setPicked] = useState<readonly SelectedIngredient[]>([]);
  const [failure, setFailure] = useState<{ message: string; needsLogin: boolean } | null>(null);
  const [pending, startTransition] = useTransition();
  const listed = useMemo(() => new Set(listedIds), [listedIds]);
  const searchable = useMemo(() => ingredients.filter(({ id }) => !listed.has(id)), [ingredients, listed]);
  const pickedIds = new Set(picked.map(({ id }) => id));

  const add = (item: SelectedIngredient) =>
    setPicked((prev) => (prev.some(({ id }) => id === item.id) ? prev : [...prev, item]));
  const drop = (id: number) => setPicked((prev) => prev.filter((item) => item.id !== id));

  function save() {
    startTransition(async () => {
      let result: ShoppingListResult;
      try {
        result = await addToShoppingList(picked.map(({ id }) => id));
      } catch (error) {
        // 서버에 닿지 못함 (인터넷 끊김 등). 그대로 두면 화면 전체가 오류 화면으로 바뀐다
        console.error("장보기 담기: 요청 실패", error);
        result = { ok: false, message: "담기 실패" };
      }
      if (!result.ok) {
        setFailure({ message: result.message, needsLogin: result.needsLogin === true });
        return;
      }
      // 떠난 화면을 브라우저가 숨겨 두었다가 다시 보여 줄 수 있어서, 고른 것을 비우고 나간다
      setFailure(null);
      setPicked([]);
      if (canGoBackInApp()) router.back();
      else router.replace(shoppingPath(from));
    });
  }

  return (
    <div className="flex flex-1 flex-col">
      <fieldset disabled={pending} className="flex min-w-0 flex-1 flex-col px-4 pt-3 pb-6">
        <IngredientSearch
          ingredients={searchable}
          aliases={aliases}
          onSelect={add}
          clearOnSelect
          labelClassName={LABEL}
          placeholder="예: 양파, 새우"
          emptyText={(query) =>
            searchIngredients(query, ingredients, aliases).some(({ id }) => listed.has(id)) ? "이미 장보기 목록에 있음" : null
          }
        />
        {picked.length > 0 && (
          <ul aria-label="고른 재료" className="mt-1 flex flex-wrap gap-2">
            {picked.map(({ id, name }) => (
              <li
                key={id}
                className="flex min-h-10 items-center rounded-sm border-[1.5px] border-main bg-main-tint pl-3.5 text-[15px] font-bold"
              >
                <span className="min-w-0 break-words break-keep">{name}</span>
                <button
                  type="button"
                  aria-label={`${name} 빼기`}
                  onClick={() => drop(id)}
                  className={cn(
                    "relative flex size-9 shrink-0 items-center justify-center rounded-sm text-ink-sub after:absolute after:-inset-1 active:bg-ink/5",
                    FOCUS,
                  )}
                >
                  <X aria-hidden className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div role="group" aria-labelledby="frequent-heading" className="mt-5">
          <p id="frequent-heading" className={LABEL}>
            자주 사는 재료
          </p>
          <ul className="mt-2.5 flex flex-wrap gap-2">
            {frequent.map((item) => {
              const isPicked = pickedIds.has(item.id);
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-pressed={isPicked}
                    disabled={listed.has(item.id)}
                    onClick={() => (isPicked ? drop(item.id) : add(item))}
                    // 보이는 높이는 36px이지만 누르는 곳은 위아래로 4px씩 넓힌다
                    className={cn(
                      "relative flex h-9 items-center rounded-sm border bg-background px-3.5 text-sm font-medium after:absolute after:inset-x-0 after:-inset-y-1 active:bg-muted disabled:bg-muted disabled:text-ink-muted disabled:opacity-60",
                      isPicked ? "border-main bg-main-tint font-bold ring-[0.5px] ring-main ring-inset" : "border-line-strong",
                      FOCUS,
                    )}
                  >
                    {item.name}
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs break-keep text-ink-sub">여러 개 고를 수 있음 · 흐린 재료는 이미 목록에 있음</p>
        </div>
      </fieldset>
      <div className="sticky bottom-0 border-t border-line bg-background px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        {failure && (
          <p role="alert" className="pb-2 text-warn">
            {failure.message}
          </p>
        )}
        {failure?.needsLogin ? (
          <Button
            type="button"
            variant="main"
            size="cta"
            onClick={() => router.push(`/login?${new URLSearchParams({ next: shoppingSearchPath(from) })}`)}
            className="h-12 w-full"
          >
            로그인
          </Button>
        ) : (
          <Button type="button" variant="main" size="cta" disabled={picked.length === 0 || pending} onClick={save} className="h-12 w-full">
            {picked.length === 0 ? "담을 재료 고르기" : `장보기 목록에 ${picked.length}개 담기`}
          </Button>
        )}
      </div>
    </div>
  );
}
