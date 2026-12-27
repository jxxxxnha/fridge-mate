"use client";

import { useMemo } from "react";
import { X } from "lucide-react";
import { FOCUS, LABEL } from "@/components/form-styles";
import { IngredientPhotoGrid } from "@/components/ingredient/ingredient-photo-grid";
import {
  IngredientSearch,
  type DictionaryAlias,
  type SelectedIngredient,
} from "@/components/ingredient/ingredient-search";
import { cn } from "@/lib/utils";
import { emptySearchText } from "./empty-search-text";

// 온보딩에서 사전의 재료를 여러 개 고르는 단계: 검색 칸, 고른 재료 칩, 사진 표 (시안 14).
// 집에 있는 식재료(ingredients-step.tsx)와 못 먹는 재료(excluded-step.tsx)가 같이 쓴다.
// 칩이나 표의 칸을 누르면 빠진다. 표에 있는 재료는 검색해서 골라도 표의 칸이 같이 골라진다.
export function PickStep({
  ingredients,
  aliases,
  picked,
  onChange,
  gridNames,
  gridLabel,
  searchPlaceholder,
  chips,
  showCount = false,
  nextStep = [],
  disabled,
}: {
  /** 고를 수 있는 사전 전체 */
  ingredients: readonly SelectedIngredient[];
  aliases: readonly DictionaryAlias[];
  /** 고른 순서대로 */
  picked: readonly SelectedIngredient[];
  onChange: (picked: readonly SelectedIngredient[]) => void;
  /** 사진 표에 둘 재료의 표준 이름. 사전에 없는 이름은 빠진다 */
  gridNames: readonly string[];
  gridLabel: string;
  searchPlaceholder: string;
  /** 칩으로 보여 줄 것. "outside-grid"는 표에 없는 재료만이다. 표에서 고를 때 칩이 쌓여 표가 밀리지 않는다 */
  chips: "all" | "outside-grid";
  /** 표 이름 옆에 고른 개수를 보여 줄지 */
  showCount?: boolean;
  /** 이 단계에는 없고 다음 단계에서 고르는 재료. 검색하면 그렇게 알려 준다 */
  nextStep?: readonly SelectedIngredient[];
  disabled: boolean;
}) {
  const grid = useMemo(
    () => gridNames.flatMap((name) => ingredients.find((item) => item.name === name) ?? []),
    [gridNames, ingredients],
  );
  const pickedIds = useMemo(() => new Set(picked.map((item) => item.id)), [picked]);
  // 이미 고른 재료는 검색 결과에 다시 나오지 않게 한다
  const searchable = useMemo(
    () => ingredients.filter((item) => !pickedIds.has(item.id)),
    [ingredients, pickedIds],
  );
  const chipItems =
    chips === "all" ? picked : picked.filter((item) => !grid.some((other) => other.id === item.id));

  function add(item: SelectedIngredient) {
    if (!pickedIds.has(item.id)) onChange([...picked, item]);
  }
  function remove(id: number) {
    onChange(picked.filter((item) => item.id !== id));
  }

  return (
    <>
      <fieldset disabled={disabled} className="min-w-0">
        <IngredientSearch
          ingredients={searchable}
          aliases={aliases}
          label="다른 재료 검색"
          labelClassName="sr-only"
          placeholder={searchPlaceholder}
          clearOnSelect
          onSelect={add}
          emptyText={(query) => emptySearchText(query, { picked, nextStep, aliases })}
        />
      </fieldset>
      {/* 검색 부품은 결과가 없을 때도 아래에 8px 빈칸이 있다. 칩과 표 제목의 간격은 그만큼 줄여 시안과 맞춘다 */}
      {chipItems.length > 0 && (
        <ul aria-label="선택한 재료" className="mb-2 flex flex-wrap gap-2">
          {chipItems.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                aria-label={`${item.name} 빼기`}
                onClick={() => remove(item.id)}
                disabled={disabled}
                className={cn(
                  "flex h-11 items-center gap-1.5 rounded-sm border border-main bg-main-tint pr-3 pl-3.5 text-sm font-bold text-ink outline-none active:bg-muted disabled:opacity-50",
                  FOCUS,
                )}
              >
                {item.name}
                <X className="size-4 text-ink-sub" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {(grid.length > 0 || showCount) && (
        <div className="mx-1 mt-2.5 mb-2 flex items-baseline justify-between gap-3">
          <p aria-hidden className={LABEL}>
            {grid.length > 0 && gridLabel}
          </p>
          {showCount && (
            <p className="text-[13px] font-bold tabular-nums text-main">{picked.length}개 선택</p>
          )}
        </div>
      )}
      {grid.length > 0 && (
        <IngredientPhotoGrid
          label={gridLabel}
          items={grid}
          checked={pickedIds}
          onToggle={(id, checked) => {
            const item = grid.find((other) => other.id === id);
            if (!item) return;
            if (checked) add(item);
            else remove(id);
          }}
          disabled={disabled}
        />
      )}
    </>
  );
}
