import {
  searchIngredients,
  type DictionaryAlias,
  type DictionaryIngredient,
} from "@/components/ingredient/search-ingredients";

/**
 * 온보딩에서 검색 결과가 없을 때 보여 줄 말. 이미 골랐거나 다음 단계에서 고르는 재료는 검색 결과에서 빠지는데,
 * "사전에 없는 재료"라고 하면 앱이 모르는 재료로 보인다. 둘 다 아니면 null이다.
 */
export function emptySearchText(
  query: string,
  { picked, nextStep, aliases }: {
    picked: readonly DictionaryIngredient[];
    nextStep: readonly DictionaryIngredient[];
    aliases: readonly DictionaryAlias[];
  },
): string | null {
  if (searchIngredients(query, picked, aliases, 1).length > 0) return "이미 선택한 재료";
  if (searchIngredients(query, nextStep, aliases, 1).length > 0) return "다음 단계에서 선택";
  return null;
}
