import {
  normalizeSearchText,
  searchIngredients,
  type DictionaryAlias,
  type DictionaryIngredient,
} from "@/components/ingredient/search-ingredients";

/** 검색어 길이 제한. 가장 긴 레시피 이름보다 넉넉하다 */
export const MAX_QUERY_LENGTH = 50;

/** 주소의 q에서 검색어를 읽는다. 없거나 띄어쓰기뿐이면 undefined이고, 이때는 추천 목록을 보여 준다 */
export function recipeSearchQuery(value: string | string[] | null | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw || normalizeSearchText(raw) === "") return undefined;
  // 글자 단위로 자른다. 이모지처럼 두 칸을 쓰는 글자가 반으로 갈라지지 않는다
  return [...raw.trim()].slice(0, MAX_QUERY_LENGTH).join("");
}

type SearchableRecipe = {
  id: number;
  title: string;
  ingredients: readonly { ingredient_id: number | null; raw_text: string }[];
};

/**
 * 검색어가 이름이나 재료에 든 레시피를 찾는다. 값은 레시피 이름에 검색어가 들었는지다.
 * 재료는 두 가지로 본다. 사전의 이름·별명으로 찾은 번호가 든 레시피와, 원문에 검색어가 든 레시피다.
 * 원문은 사전에 연결된 재료도 본다. "등심"은 사전에 없지만 "돼지등심"은 돼지고기로 연결돼 있다.
 * DB에 검색어를 보내지 않고 받은 자료에서 거른다. "%"나 "_"도 보통 글자로 비교하고, 검색어가 DB 기록에 남지 않는다.
 */
export function matchRecipes(
  query: string,
  { recipes, ingredients, aliases }: {
    recipes: readonly SearchableRecipe[];
    ingredients: readonly DictionaryIngredient[];
    aliases: readonly DictionaryAlias[];
  },
): Map<number, boolean> {
  const q = normalizeSearchText(query);
  const matched = new Map<number, boolean>();
  if (q === "") return matched;

  // 재료 고르는 칸과 달리 레시피가 빠지지 않게 찾은 재료를 모두 쓴다
  const ingredientIds = new Set(searchIngredients(query, ingredients, aliases, Infinity).map(({ id }) => id));
  for (const recipe of recipes) {
    const inTitle = normalizeSearchText(recipe.title).includes(q);
    if (inTitle || recipe.ingredients.some(({ ingredient_id, raw_text }) =>
      (ingredient_id !== null && ingredientIds.has(ingredient_id))
      || normalizeSearchText(rawIngredientName(raw_text)).includes(q))) {
      matched.set(recipe.id, inTitle);
    }
  }
  return matched;
}

/**
 * 원문에서 묶음 이름, 양, 문장 부호를 뺀다. "소스 : 고추장 15g" → "고추장", "양념 참기름(5g)" → "참기름".
 * 빼지 않으면 "g"나 "("로 찾을 때 거의 모든 레시피가 나온다.
 */
function rawIngredientName(rawText: string): string {
  return rawText
    .replace(/<[^>]*>/g, " ")
    .replace(/^.*[:：]/, "")
    .replace(/[\d¼-¾⅐-⅞][\d¼-¾⅐-⅞.,/~]*(?:\s?[a-z㎍-㏄ℓ]+|[가-힣]{0,3})/gi, " ")
    .replace(/약간|적당량/g, " ")
    .replace(/[^\p{L}]+/gu, " ")
    .trim()
    // 쌍점 없이 적은 묶음 이름. 뒤에 재료가 있을 때만 뺀다 ("육수 200g"의 육수는 재료다)
    .replace(/^(?:(?:\S*재료|양념장?|육수|소스) )+/, "");
}
