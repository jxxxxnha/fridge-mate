"use client";

import { useMemo } from "react";
import { X } from "lucide-react";
import { IngredientSearch, type DictionaryAlias, type SelectedIngredient } from "./ingredient-search";

// 못 먹는 재료 고르기. 검색해서 고르면 칩으로 쌓이고, 칩을 누르면 빠진다.
// 온보딩(AUTH-3)과 재료 설정(MY-3)이 같이 쓴다. 제목은 화면마다 크기가 달라서 부르는 쪽이 둔다.
export function ExcludedPicker({
  ingredients,
  aliases,
  excluded,
  onChange,
  disabled,
}: {
  /** 고를 수 있는 사전 전체 (물 제외) */
  ingredients: readonly SelectedIngredient[];
  aliases: readonly DictionaryAlias[];
  excluded: readonly SelectedIngredient[];
  onChange: (excluded: readonly SelectedIngredient[]) => void;
  disabled: boolean;
}) {
  // 이미 고른 재료는 검색 결과에 다시 나오지 않게 한다
  const searchable = useMemo(() => {
    const picked = new Set(excluded.map((item) => item.id));
    return ingredients.filter((item) => !picked.has(item.id));
  }, [ingredients, excluded]);

  return (
    <>
      {excluded.length > 0 && (
        <ul aria-label="고른 재료" className="flex flex-wrap gap-2">
          {excluded.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                aria-label={`${item.name} 빼기`}
                onClick={() => onChange(excluded.filter((other) => other.id !== item.id))}
                disabled={disabled}
                className="flex h-11 items-center gap-1.5 rounded-full border border-border pl-4 pr-3 text-base active:bg-muted disabled:opacity-50"
              >
                {item.name}
                <X className="size-4 text-muted-foreground" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <fieldset disabled={disabled} className="min-w-0">
        <IngredientSearch
          ingredients={searchable}
          aliases={aliases}
          clearOnSelect
          onSelect={(item) => {
            if (!excluded.some((other) => other.id === item.id)) onChange([...excluded, item]);
          }}
        />
      </fieldset>
    </>
  );
}
