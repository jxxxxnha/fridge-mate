"use client";

import type { DictionaryAlias, SelectedIngredient } from "@/components/ingredient/ingredient-search";
import { COMMON_INGREDIENTS } from "./common-ingredients";
import { PickStep } from "./pick-step";

export const INGREDIENTS_HINT = "선택한 재료는 냉장고에 등록";

// 온보딩의 집에 있는 식재료 고르기. 시안이 없어 못 먹는 재료(시안 14)의 모양을 따른다.
// 수량과 소비기한은 묻지 않는다. 온보딩을 마칠 때 비워 둔 채로 냉장고에 들어간다.
export function IngredientsStep(props: {
  /** 고를 수 있는 사전의 재료 (기본 양념, 물, 직접 추가한 재료 제외) */
  ingredients: readonly SelectedIngredient[];
  aliases: readonly DictionaryAlias[];
  picked: readonly SelectedIngredient[];
  onChange: (picked: readonly SelectedIngredient[]) => void;
  /** 다음 단계에서 고르는 기본 양념 */
  nextStep: readonly SelectedIngredient[];
  disabled: boolean;
}) {
  return (
    <PickStep
      {...props}
      gridNames={COMMON_INGREDIENTS}
      gridLabel="자주 쓰는 재료"
      searchPlaceholder="다른 재료 검색 (예: 고구마, 상추)"
      chips="outside-grid"
      showCount
    />
  );
}
