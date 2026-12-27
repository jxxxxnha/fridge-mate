"use client";

import { useMemo } from "react";
import { X } from "lucide-react";
import { FOCUS, LABEL } from "@/components/form-styles";
import { cn } from "@/lib/utils";
import { IngredientSearch, type DictionaryAlias, type SelectedIngredient } from "./ingredient-search";

// 추천에서 뺄 재료 고르기. 검색해서 고르면 칩으로 쌓이고, 칩을 누르면 빠진다.
// 재료 설정(MY-3, 시안 10)이 쓴다. 온보딩(AUTH-3)은 사진 표가 있는 onboarding/excluded-step.tsx를 쓴다.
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
        <ul aria-label="선택한 재료" className="mb-3 flex flex-wrap gap-x-2 gap-y-2.5">
          {excluded.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                aria-label={`${item.name} 빼기`}
                onClick={() => onChange(excluded.filter((other) => other.id !== item.id))}
                disabled={disabled}
                // 칩은 34px이고 누르는 곳은 위아래로 5px씩 넓혀 44px이다 (DESIGN.md 5장)
                className={cn(
                  "relative flex min-h-8.5 items-center gap-2 rounded-sm border border-line-strong bg-background py-1 pr-2.5 pl-3 text-left text-sm font-semibold outline-none before:absolute before:-inset-y-[5px] before:inset-x-0 active:bg-muted disabled:opacity-50",
                  FOCUS,
                )}
              >
                {item.name}
                <X className="size-4 shrink-0 text-ink-sub" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <fieldset disabled={disabled} className="min-w-0">
        <IngredientSearch
          ingredients={searchable}
          aliases={aliases}
          labelClassName={LABEL}
          placeholder="검색해서 추가"
          clearOnSelect
          onSelect={(item) => {
            if (!excluded.some((other) => other.id === item.id)) onChange([...excluded, item]);
          }}
        />
      </fieldset>
    </>
  );
}
