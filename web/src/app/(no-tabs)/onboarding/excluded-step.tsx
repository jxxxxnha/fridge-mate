"use client";

import type { DictionaryAlias, SelectedIngredient } from "@/components/ingredient/ingredient-search";
import { OFTEN_EXCLUDED } from "./often-excluded";
import { PickStep } from "./pick-step";

// 온보딩의 못 먹는 재료 고르기 (시안 14): 검색 칸과 자주 빼는 재료 사진 표.
// 표에서 골랐든 검색해서 골랐든 고른 순서대로 검색 칸 아래에 칩으로 쌓인다.
export function ExcludedStep({
  excluded,
  ...props
}: {
  /** 고를 수 있는 사전 전체 (물 제외) */
  ingredients: readonly SelectedIngredient[];
  aliases: readonly DictionaryAlias[];
  /** 고른 순서대로 */
  excluded: readonly SelectedIngredient[];
  onChange: (excluded: readonly SelectedIngredient[]) => void;
  disabled: boolean;
}) {
  return (
    <PickStep
      {...props}
      picked={excluded}
      gridNames={OFTEN_EXCLUDED}
      gridLabel="자주 빼는 재료"
      searchPlaceholder="다른 재료 검색 (예: 오이, 가지)"
      chips="all"
    />
  );
}
