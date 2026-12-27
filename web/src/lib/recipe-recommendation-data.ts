import "server-only";

import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { groupRecipes, recommendRecipes, type RecommendationInput, type RecommendedRecipe } from "@/lib/recipe-recommendation";
import { fetchAllRows } from "@/lib/supabase/fetch-all-rows";
import { createClient } from "@/lib/supabase/server";

export type DisplayRecipe = RecommendedRecipe & {
  title: string;
  image_url: string | null;
  missing_ingredients: { ingredient_id: number | null; name: string }[];
  /** 이 레시피에 쓰는 임박 재료. 순서는 uses_expiring_ids와 같다 */
  expiring_ingredients: { ingredient_id: number; name: string }[];
};

export type DisplayRecommendationResult = {
  has_inventory: boolean;
  recipes: DisplayRecipe[];
  filtered_ingredients?: { ingredient_id: number; name: string }[];
  /** 추천 조건을 통과하지 못한 레시피. 부족한 재료가 적은 순서다. includeNeedsMore로 부르고 재료로 거를 때만 있다 */
  needs_more_recipes?: DisplayRecipe[];
};

export class RecommendationUnauthorizedError extends Error {}

// 기본 양념 체크 목록에는 넣지 않고, 추천의 보유 비율에서만 제외한다.
const RECIPE_SEASONING_NAMES = new Set(["우스터소스", "쌈장", "두반장", "육수", "버섯마늘소금"]);

export async function getRecipeRecommendations(
  options: { ingredientIds?: number[]; includeNeedsMore?: boolean } = {},
): Promise<DisplayRecommendationResult> {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  // 인증 서버의 5xx나 네트워크 장애는 로그인 문제가 아니라 잠깐의 장애다 (냉장고 목록, 분석 요청과 같은 기준).
  // 로그인 필요로 보지 않아서, 목록 화면은 [다시 시도]를 보여 주고 추천 API는 401 대신 500을 돌려준다
  if (isAuthRetryableFetchError(authError)) throw new Error("인증 서버 일시 장애", { cause: authError });
  if (authError || !user) throw new RecommendationUnauthorizedError("로그인 필요");

  // 사용자별 행은 RLS에 더해 user_id로 한 번 더 제한한다. 캐시하지 않아 상태 변경을 즉시 반영한다.
  const [inventoryResult, prefsResult, ingredientsResult, recipesResult, recipeIngredientsResult] = await Promise.all([
    supabase.from("inventory").select("ingredient_id, quantity, unit, expires_at").eq("user_id", user.id).eq("status", "active"),
    supabase.from("user_ingredient_prefs").select("ingredient_id, kind").eq("user_id", user.id),
    // 사전·레시피 표는 1000행을 넘을 수 있어 나눠 읽는다.
    fetchAllRows((from, to) => supabase.from("ingredients")
      .select("id, name, is_basic_seasoning, is_always_available", { count: "exact" }).order("id").range(from, to)),
    fetchAllRows((from, to) => supabase.from("recipes")
      .select("id, title, image_url", { count: "exact" }).eq("is_recommendable", true).order("id").range(from, to)),
    fetchAllRows((from, to) => supabase.from("recipe_ingredients")
      .select("recipe_id, ingredient_id, is_optional, recipe_name, raw_text, is_unmatched_seasoning", { count: "exact" }).order("id").range(from, to)),
  ]);

  if (inventoryResult.error || prefsResult.error || ingredientsResult.error || recipesResult.error || recipeIngredientsResult.error) {
    throw new Error("추천 데이터 조회 실패", {
      cause: inventoryResult.error ?? prefsResult.error ?? ingredientsResult.error ?? recipesResult.error ?? recipeIngredientsResult.error,
    });
  }

  const ingredients = ingredientsResult.data;
  const water = ingredients.find((item) => item.is_always_available);
  if (!water) throw new Error("사전에 항상 있는 재료가 없다");

  const ingredient_names = Object.fromEntries(ingredients.map(({ id, name }) => [id, name]));
  const selectedIds = [...new Set(options.ingredientIds ?? [])]
    .filter((id) => Number.isSafeInteger(id) && id > 0 && Object.hasOwn(ingredient_names, id))
    .slice(0, 10);
  const selectedIdSet = new Set(selectedIds);
  const recipeIngredientsById = new Map<number, {
    ingredient_id: number | null;
    is_optional: boolean;
    recipe_name: string | null;
    raw_text: string;
    is_unmatched_seasoning: boolean | null;
  }[]>();
  for (const item of recipeIngredientsResult.data) {
    const rows = recipeIngredientsById.get(item.recipe_id) ?? [];
    rows.push({
      ingredient_id: item.ingredient_id,
      is_optional: item.is_optional,
      recipe_name: item.recipe_name,
      raw_text: item.raw_text,
      is_unmatched_seasoning: item.is_unmatched_seasoning,
    });
    recipeIngredientsById.set(item.recipe_id, rows);
  }

  const input: RecommendationInput = {
    inventory: inventoryResult.data,
    basic_seasoning_ids: ingredients.filter((item) => item.is_basic_seasoning).map((item) => item.id),
    recipe_seasoning_ids: ingredients.filter((item) => RECIPE_SEASONING_NAMES.has(item.name)).map((item) => item.id),
    staple_ids: prefsResult.data.filter((item) => item.kind === "staple").map((item) => item.ingredient_id),
    excluded_ids: prefsResult.data.filter((item) => item.kind === "excluded").map((item) => item.ingredient_id),
    water_ingredient_id: water.id,
    recipes: recipesResult.data.map((recipe) => ({
      recipe_id: recipe.id,
      ingredients: recipeIngredientsById.get(recipe.id) ?? [],
    })),
    ingredient_names,
  };

  const recipeById = new Map(recipesResult.data.map((recipe) => [recipe.id, recipe]));
  const toDisplayRecipes = (results: RecommendedRecipe[]): DisplayRecipe[] => results.filter((result) =>
    selectedIds.length === 0 || (recipeIngredientsById.get(result.recipe_id) ?? [])
      .some(({ ingredient_id, is_optional }) => !is_optional && ingredient_id !== null && selectedIdSet.has(ingredient_id)),
  ).map((result) => {
    const recipe = recipeById.get(result.recipe_id);
    if (!recipe) throw new Error(`레시피 ${result.recipe_id}의 정보가 없다`);
    return {
      ...result,
      title: recipe.title,
      image_url: recipe.image_url,
      missing_ingredients: [...result.missing_ingredient_ids.map((ingredient_id) => {
        const name = ingredient_names[ingredient_id];
        if (!name) throw new Error(`재료 ${ingredient_id}의 이름이 없다`);
        return { ingredient_id, name };
      }), ...result.missing_unmatched_names.map((name) => ({ ingredient_id: null, name }))],
      // 냉장고 재료와 사전을 같이 읽어서, 그 사이에 사전에 새로 들어온 재료는 이름이 없을 수 있다.
      // 카드의 그림에만 쓰는 값이라 그 재료만 빼고 추천은 그대로 보여 준다
      expiring_ingredients: result.uses_expiring_ids.flatMap((ingredient_id) => {
        const name = ingredient_names[ingredient_id];
        return name ? [{ ingredient_id, name }] : [];
      }),
    };
  });

  // 거를 재료 없이 부르면 레시피 전체가 "재료가 더 필요한 레시피"가 되므로 나누지 않는다
  const grouped = options.includeNeedsMore && selectedIds.length > 0 ? groupRecipes(input) : null;
  return {
    has_inventory: inventoryResult.data.length > 0,
    ...(selectedIds.length > 0 ? {
      filtered_ingredients: selectedIds.map((ingredient_id) => ({ ingredient_id, name: ingredient_names[ingredient_id] })),
    } : {}),
    recipes: toDisplayRecipes(grouped ? grouped.recommended : recommendRecipes(input).recipes),
    ...(grouped ? { needs_more_recipes: toDisplayRecipes(grouped.needs_more) } : {}),
  };
}
