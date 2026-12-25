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
import { OFTEN_EXCLUDED } from "./often-excluded";

// 온보딩의 못 먹는 재료 고르기 (시안 14): 검색 칸과 자주 빼는 재료 사진 표.
// 표에서 골랐든 검색해서 골랐든 고른 순서대로 검색 칸 아래에 칩으로 쌓인다. 칩이나 표의 칸을 누르면 빠진다.
// 표에 있는 재료는 검색해서 골라도 표의 칸이 같이 골라진다.
export function ExcludedStep({
  ingredients,
  aliases,
  excluded,
  onChange,
  disabled,
}: {
  /** 고를 수 있는 사전 전체 (물 제외) */
  ingredients: readonly SelectedIngredient[];
  aliases: readonly DictionaryAlias[];
  /** 고른 순서대로 */
  excluded: readonly SelectedIngredient[];
  onChange: (excluded: readonly SelectedIngredient[]) => void;
  disabled: boolean;
}) {
  const often = useMemo(
    () => OFTEN_EXCLUDED.flatMap((name) => ingredients.find((item) => item.name === name) ?? []),
    [ingredients],
  );
  const picked = useMemo(() => new Set(excluded.map((item) => item.id)), [excluded]);
  // 이미 고른 재료는 검색 결과에 다시 나오지 않게 한다
  const searchable = useMemo(
    () => ingredients.filter((item) => !picked.has(item.id)),
    [ingredients, picked],
  );

  function add(item: SelectedIngredient) {
    if (!picked.has(item.id)) onChange([...excluded, item]);
  }
  function remove(id: number) {
    onChange(excluded.filter((item) => item.id !== id));
  }

  return (
    <>
      <fieldset disabled={disabled} className="min-w-0">
        <IngredientSearch
          ingredients={searchable}
          aliases={aliases}
          label="다른 재료 검색"
          labelClassName="sr-only"
          placeholder="다른 재료 검색 (예: 오이, 가지)"
          clearOnSelect
          onSelect={add}
        />
      </fieldset>
      {/* 검색 부품은 결과가 없을 때도 아래에 8px 빈칸이 있다. 칩과 표 제목의 간격은 그만큼 줄여 시안과 맞춘다 */}
      {excluded.length > 0 && (
        <ul aria-label="선택한 재료" className="mb-2 flex flex-wrap gap-2">
          {excluded.map((item) => (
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
      {often.length > 0 && (
        <>
          <p aria-hidden className={cn("mx-1 mt-2.5 mb-2", LABEL)}>
            자주 빼는 재료
          </p>
          <IngredientPhotoGrid
            label="자주 빼는 재료"
            items={often}
            checked={picked}
            onToggle={(id, checked) => {
              const item = often.find((other) => other.id === id);
              if (!item) return;
              if (checked) add(item);
              else remove(id);
            }}
            disabled={disabled}
          />
        </>
      )}
    </>
  );
}
