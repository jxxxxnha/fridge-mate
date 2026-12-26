"use client";

import { useMemo } from "react";
import { X } from "lucide-react";
import { IngredientSearch, type DictionaryAlias, type SelectedIngredient } from "./ingredient-search";

// 추천에서 뺄 재료 고르기. 검색해서 고르면 칩으로 쌓이고, 칩을 누르면 빠진다.
// 재료 설정(MY-3)이 쓴다. 온보딩(AUTH-3)은 사진 표가 있는 onboarding/excluded-step.tsx를 쓴다.
// 제목은 부르는 쪽이 둔다. 온보딩은 처음 보는 사람도 바로 알게 "못 먹는 재료", 재료 설정은 앱에서 쓰는 이름 "제외 재료"다.

/** 제목 아래 설명 한 줄. 두 화면이 같은 말을 써서 "제외"라는 이름을 온보딩에서 먼저 알린다 */
export const EXCLUDED_HINT = "선택한 재료가 들어간 레시피는 추천에서 제외";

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
        <ul aria-label="선택한 재료" className="flex flex-wrap gap-2">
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
