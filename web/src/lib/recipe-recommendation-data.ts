import "server-only";

import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { resolveExcludedIds } from "@/lib/excluded-groups";
import type { RecipesSource } from "@/lib/recipe-ingredient-filter";
import {
  byFewestMissing,
  createRecipeComparer,
  groupRecipes,
  recommendRecipes,
  type RecommendationInput,
  type RecommendedRecipe,
} from "@/lib/recipe-recommendation";
import { matchRecipes } from "@/lib/recipe-search";
import { isSocialRecommendable, toRecipeSns, type RecipeSns } from "@/lib/recipe-social";
import { fetchAllRows } from "@/lib/supabase/fetch-all-rows";
import { createClient } from "@/lib/supabase/server";

export type MissingKind = "core" | "support" | "seasoning";

const MISSING_KINDS: readonly MissingKind[] = ["core", "support", "seasoning"];

export type DisplayRecipe = RecommendedRecipe & {
  title: string;
  image_url: string | null;
  /** 부족한 재료. 필수(core), 보조(support), 양념(seasoning) 순서다 */
  missing_ingredients: { ingredient_id: number | null; name: string; kind: MissingKind }[];
  /** 이 레시피에 쓰는 임박 재료. 순서는 uses_expiring_ids와 같다 */
  expiring_ingredients: { ingredient_id: number; name: string }[];
  /** SNS 레시피의 출처와 인기 여부. 식약처 레시피는 null이다 */
  sns: RecipeSns | null;
  /** 이 레시피의 재료 가운데 가진 것. 순서는 owned_ingredient_ids와 같다. 그림을 보여 주는 SNS 레시피에만 있다 */
  owned_ingredients?: { ingredient_id: number; name: string }[];
  /** 이 레시피에 든 제외 재료(못 먹는 재료). 검색 결과에만 있다. 추천은 제외 재료가 든 레시피를 뺀다 */
  excluded_ingredients?: { ingredient_id: number; name: string }[];
};

export type DisplayRecommendationResult = {
  has_inventory: boolean;
  recipes: DisplayRecipe[];
  filtered_ingredients?: { ingredient_id: number; name: string }[];
  /** 추천 조건을 통과하지 못한 레시피. 부족한 재료가 적은 순서다. includeNeedsMore로 부르고, 재료나 SNS로 거를 때만 있다 */
  needs_more_recipes?: DisplayRecipe[];
};

/** 레시피 넘겨 보기(/discover)의 카드 한 장 */
export type DiscoverRecipe = {
  recipe_id: number;
  title: string;
  image_url: string;
  /** 양념과 제외 재료를 뺀 재료 이름. 선택 재료도 넣고, 개수를 줄이지 않는다 */
  ingredients: string[];
};

export type DiscoverResult = {
  recipes: DiscoverRecipe[];
  /** 이어서 볼 레시피가 더 있는지 */
  has_more: boolean;
  /** 지금은 보여 주지 않는 레시피의 번호 (못 먹는 재료가 든 것 등). 화면이 이미 본 카드에서도 뺀다 */
  hidden_ids: number[];
  /** 대체 재료가 있는 레시피의 현재 재료 목록. 설정을 바꾸고 돌아오면 이미 본 카드에도 반영한다 */
  alternative_ingredients: Record<number, string[]>;
  /** 온보딩을 마치지 않은 사람인지. 화면이 온보딩과 재료 설정으로 가는 버튼을 보여 준다 */
  needs_onboarding: boolean;
};

export class RecommendationUnauthorizedError extends Error {}

type RecipeIngredientRow = {
  id: number;
  recipe_id: number;
  ingredient_id: number | null;
  is_optional: boolean;
  recipe_name: string | null;
  raw_text: string;
  is_unmatched_seasoning: boolean | null;
  ingredient_role: string | null;
  alternative_group: string | null;
  alternative_group_minimum: number | null;
};

// 기본 양념 체크 목록에는 넣지 않고, 추천의 보유 비율에서만 제외한다.
const RECIPE_SEASONING_NAMES = new Set(["우스터소스", "쌈장", "두반장", "육수", "버섯마늘소금"]);

const DISCOVER_PAGE_SIZE = 10;

/**
 * 레시피 추천, 검색과 장보기 추천이 같이 쓰는 자료를 읽는다. 로그인한 사용자의 냉장고와 재료 설정, 사전, 추천 대상 레시피다.
 * 별명은 검색할 때만 읽는다. 장보기 추천은 같은 요청에서 목록을 그릴 때 읽은 내 재고를 그대로 쓴다.
 */
export async function loadRecipeData({ forSearch, inventory }: {
  forSearch: boolean;
  inventory?: RecommendationInput["inventory"];
}) {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  // 인증 서버의 5xx나 네트워크 장애는 로그인 문제가 아니라 잠깐의 장애다 (냉장고 목록, 분석 요청과 같은 기준).
  // 로그인 필요로 보지 않아서, 목록 화면은 [다시 시도]를 보여 주고 추천 API는 401 대신 500을 돌려준다
  if (isAuthRetryableFetchError(authError)) throw new Error("인증 서버 일시 장애", { cause: authError });
  if (authError || !user) throw new RecommendationUnauthorizedError("로그인 필요");

  // 사용자별 행은 RLS에 더해 user_id로 한 번 더 제한한다. 캐시하지 않아 상태 변경을 즉시 반영한다.
  const [inventoryResult, prefsResult, groupsResult, ingredientsResult, recipesResult, recipeIngredientsResult, linksResult, aliasesResult] = await Promise.all([
    inventory !== undefined
      ? { data: inventory, error: null }
      : fetchAllRows((from, to) => supabase.from("inventory")
        .select("ingredient_id, quantity, unit, expires_at", { count: "exact" })
        .eq("user_id", user.id).eq("status", "active").order("id").range(from, to)),
    fetchAllRows((from, to) => supabase.from("user_ingredient_prefs")
      .select("ingredient_id, kind", { count: "exact" })
      .eq("user_id", user.id).order("id").range(from, to)),
    // 못 먹는 재료로 고른 묶음 (#285)
    fetchAllRows((from, to) => supabase.from("user_excluded_groups")
      .select("group_key, off_ingredient_ids", { count: "exact" })
      .eq("user_id", user.id).order("group_key").range(from, to)),
    // 사전·레시피 표는 1000행을 넘을 수 있어 나눠 읽는다.
    fetchAllRows((from, to) => supabase.from("ingredients")
      .select("id, name, category, owner_id, is_basic_seasoning, is_always_available", { count: "exact" }).order("id").range(from, to)),
    fetchAllRows((from, to) => supabase.from("recipes")
      // SNS 정보는 같은 요청에서 붙여 읽는다. 행이 없는 레시피도 빠지지 않고 null로 온다
      .select("id, title, image_url, source, social:recipe_social_metadata(channel_name, is_trending, is_recommendable)", { count: "exact" })
      .eq("is_recommendable", true).order("id").range(from, to)),
    fetchAllRows((from, to) => supabase.from("recipe_ingredients")
      .select("id, recipe_id, ingredient_id, is_optional, recipe_name, raw_text, is_unmatched_seasoning, ingredient_role, alternative_group, alternative_group_minimum", { count: "exact" }).order("id").range(from, to)),
    // 사전에 없는 레시피 재료 가운데 내가 추가한 재료와 이름이 같은 것 (#303). 추가한 재료가 없으면 빈 목록이다
    fetchAllRows((from, to) => supabase.from("my_recipe_ingredient_links")
      .select("recipe_ingredient_id, ingredient_id", { count: "exact" }).order("recipe_ingredient_id").range(from, to)),
    forSearch
      ? fetchAllRows((from, to) => supabase.from("ingredient_aliases")
        .select("ingredient_id, alias", { count: "exact" }).order("id").range(from, to))
      : { data: [], error: null },
  ]);

  // 마이그레이션을 아직 올리지 않은 미리보기 DB에서도 기존 레시피를 보여 준다.
  const missingRoleColumns = recipeIngredientsResult.error
    && "code" in recipeIngredientsResult.error && recipeIngredientsResult.error.code === "42703"
    && /ingredient_role|alternative_group/.test(recipeIngredientsResult.error.message);
  const legacyRecipeIngredientsResult = missingRoleColumns
    ? await fetchAllRows((from, to) => supabase.from("recipe_ingredients")
      .select("id, recipe_id, ingredient_id, is_optional, recipe_name, raw_text, is_unmatched_seasoning", { count: "exact" })
      .order("id").range(from, to))
    : null;
  const ingredientError = legacyRecipeIngredientsResult?.error ?? (missingRoleColumns ? null : recipeIngredientsResult.error);

  if (inventoryResult.error || prefsResult.error || groupsResult.error || ingredientsResult.error || recipesResult.error || ingredientError || linksResult.error || aliasesResult.error) {
    throw new Error("추천 데이터 조회 실패", {
      cause: inventoryResult.error ?? prefsResult.error ?? groupsResult.error ?? ingredientsResult.error ?? recipesResult.error ?? ingredientError ?? linksResult.error ?? aliasesResult.error,
    });
  }

  const ingredients = ingredientsResult.data;
  const water = ingredients.find((item) => item.is_always_available);
  if (!water) throw new Error("사전에 항상 있는 재료가 없다");

  const ingredient_names = Object.fromEntries(ingredients.map(({ id, name }) => [id, name]));
  // 사전과 따로 읽어서, 그 사이에 추가한 재료는 이름이 없을 수 있다. 그런 재료는 잇지 않고 다음에 읽을 때 잇는다
  const links = new Map(linksResult.data.flatMap((link) =>
    link.recipe_ingredient_id !== null && link.ingredient_id !== null && Object.hasOwn(ingredient_names, link.ingredient_id)
      ? [[link.recipe_ingredient_id, link.ingredient_id] as const] : []));
  const recipeIngredientsById = new Map<number, RecipeIngredientRow[]>();
  const ingredientRows = legacyRecipeIngredientsResult?.data?.map((item) => ({
    ...item, ingredient_role: null, alternative_group: null, alternative_group_minimum: null,
  })) ?? recipeIngredientsResult.data!;
  for (const item of ingredientRows) {
    const rows = recipeIngredientsById.get(item.recipe_id) ?? [];
    // 공식 재료와 이어진 행은 그대로 둔다
    rows.push(item.ingredient_id === null ? { ...item, ingredient_id: links.get(item.id) ?? null } : item);
    recipeIngredientsById.set(item.recipe_id, rows);
  }

  // 추천 대상 여부는 recipes와 recipe_social_metadata 두 곳에 있고, 하나라도 꺼져 있으면 뺀다 (설계 문서 6-3)
  const recipes = recipesResult.data.filter(({ social }) => isSocialRecommendable(social));

  const input: RecommendationInput = {
    inventory: inventoryResult.data,
    basic_seasoning_ids: ingredients.filter((item) => item.is_basic_seasoning).map((item) => item.id),
    recipe_seasoning_ids: ingredients.filter((item) => RECIPE_SEASONING_NAMES.has(item.name)).map((item) => item.id),
    staple_ids: prefsResult.data.filter((item) => item.kind === "staple").map((item) => item.ingredient_id),
    // 하나씩 고른 재료와 묶음을 재료로 푼 것을 합친다. 추천, 검색, 넘겨 보기, 장보기가 모두 이 값을 쓴다
    excluded_ids: resolveExcludedIds(
      prefsResult.data.filter((item) => item.kind === "excluded").map((item) => item.ingredient_id),
      groupsResult.data,
      ingredients,
    ),
    water_ingredient_id: water.id,
    recipes: recipes.map((recipe) => ({
      recipe_id: recipe.id,
      ingredients: recipeIngredientsById.get(recipe.id) ?? [],
    })),
    ingredient_names,
  };

  const recipeById = new Map(recipes.map((recipe) => [recipe.id, recipe]));
  const seasonings = new Set([...input.basic_seasoning_ids, ...(input.recipe_seasoning_ids ?? [])]);
  const toDisplayRecipe = (result: RecommendedRecipe): DisplayRecipe => {
    const recipe = recipeById.get(result.recipe_id);
    if (!recipe) throw new Error(`레시피 ${result.recipe_id}의 정보가 없다`);
    const supportIds = new Set(result.missing_support_ids);
    const supportNames = new Set(result.missing_support_names);
    const missing: DisplayRecipe["missing_ingredients"] = [
      ...result.missing_ingredient_ids.map((ingredient_id) => {
        const name = ingredient_names[ingredient_id];
        if (!name) throw new Error(`재료 ${ingredient_id}의 이름이 없다`);
        const kind = seasonings.has(ingredient_id) ? "seasoning" : supportIds.has(ingredient_id) ? "support" : "core";
        return { ingredient_id, name, kind } as const;
      }),
      ...result.missing_unmatched_names.map((name) =>
        ({ ingredient_id: null, name, kind: supportNames.has(name) ? "support" : "core" } as const)),
      ...(result.missing_alternative_names ?? []).map((name) => ({ ingredient_id: null, name, kind: "core" } as const)),
    ];
    const sns = toRecipeSns(recipe.source, recipe.social);
    // 냉장고 재료와 사전을 같이 읽어서, 그 사이에 사전에 새로 들어온 재료는 이름이 없을 수 있다.
    // 카드의 그림에만 쓰는 값이라 그 재료만 빼고 추천은 그대로 보여 준다
    const named = (ids: readonly number[]) => ids.flatMap((ingredient_id) => {
      const name = ingredient_names[ingredient_id];
      return name ? [{ ingredient_id, name }] : [];
    });
    return {
      ...result,
      title: recipe.title,
      image_url: recipe.image_url,
      sns,
      ...(sns ? { owned_ingredients: named(result.owned_ingredient_ids) } : {}),
      missing_ingredients: MISSING_KINDS.flatMap((kind) => missing.filter((item) => item.kind === kind)),
      expiring_ingredients: named(result.uses_expiring_ids),
    };
  };

  return { supabase, userId: user.id, input, recipes, ingredients, aliases: aliasesResult.data, recipeIngredientsById, toDisplayRecipe };
}

export async function getRecipeRecommendations(
  options: { ingredientIds?: number[]; includeNeedsMore?: boolean; source?: RecipesSource } = {},
): Promise<DisplayRecommendationResult> {
  const { input, recipeIngredientsById, toDisplayRecipe } = await loadRecipeData({ forSearch: false });
  const { ingredient_names } = input;
  const selectedIds = [...new Set(options.ingredientIds ?? [])]
    .filter((id) => Number.isSafeInteger(id) && id > 0 && Object.hasOwn(ingredient_names, id))
    .slice(0, 10);
  const selectedIdSet = new Set(selectedIds);
  const toDisplayRecipes = (results: RecommendedRecipe[]): DisplayRecipe[] => results.filter((result) =>
    selectedIds.length === 0 || (recipeIngredientsById.get(result.recipe_id) ?? [])
      .some(({ ingredient_id, is_optional }) => !is_optional && ingredient_id !== null && selectedIdSet.has(ingredient_id)),
  ).map(toDisplayRecipe)
    // 추천에는 SNS 레시피를 섞지 않는다. SNS로 거를 때만 SNS 레시피를 준다
    .filter(({ sns }) => (sns !== null) === (options.source === "sns"));

  // 재료나 SNS로 거르지 않고 부르면 레시피 전체가 "재료가 더 필요한 레시피"가 되므로 나누지 않는다
  const isFiltered = selectedIds.length > 0 || options.source === "sns";
  const grouped = options.includeNeedsMore && isFiltered ? groupRecipes(input) : null;
  return {
    has_inventory: input.inventory.length > 0,
    ...(selectedIds.length > 0 ? {
      filtered_ingredients: selectedIds.map((ingredient_id) => ({ ingredient_id, name: ingredient_names[ingredient_id] })),
    } : {}),
    recipes: toDisplayRecipes(grouped ? grouped.recommended : recommendRecipes(input).recipes),
    ...(grouped ? { needs_more_recipes: toDisplayRecipes(grouped.needs_more) } : {}),
  };
}

/**
 * 이름이나 재료에 검색어가 든 레시피를 찾는다. 냉장고가 비었거나 재료가 부족해도 돌려준다.
 * 이름에 검색어가 든 레시피가 먼저이고, 그 안에서는 부족한 재료가 적은 순서다.
 * 제외 재료가 든 레시피는 빼지 않고 excluded_ingredients에 적는다. 이름을 알고 찾았는데 없으면 없는 레시피로 보인다.
 */
export async function searchRecipes(query: string): Promise<DisplayRecipe[]> {
  const { input, recipes, ingredients, aliases, recipeIngredientsById, toDisplayRecipe } = await loadRecipeData({ forSearch: true });
  const matched = matchRecipes(query, {
    recipes: recipes.map(({ id, title }) => ({
      id,
      title,
      ingredients: (recipeIngredientsById.get(id) ?? []).map(({ ingredient_id, raw_text }) => ({ ingredient_id, raw_text })),
    })),
    ingredients,
    aliases,
  });

  const compare = createRecipeComparer(input, undefined, input.excluded_ids);
  const excluded = new Set(input.excluded_ids);
  return input.recipes
    .filter(({ recipe_id }) => matched.has(recipe_id))
    .flatMap((recipe) => compare(recipe) ?? [])
    .sort((a, b) => Number(matched.get(b.recipe.recipe_id)) - Number(matched.get(a.recipe.recipe_id)) || byFewestMissing(a, b))
    .map(({ recipe }) => {
      const excludedIds = new Set((recipeIngredientsById.get(recipe.recipe_id) ?? [])
        .flatMap(({ ingredient_id }) => ingredient_id !== null && excluded.has(ingredient_id) ? [ingredient_id] : []));
      return {
        ...toDisplayRecipe(recipe),
        excluded_ingredients: [...excludedIds].map((ingredient_id) => ({ ingredient_id, name: input.ingredient_names[ingredient_id] })),
      };
    });
}

/**
 * 레시피 넘겨 보기(/discover)에서 다음에 보여 줄 레시피 10개. 냉장고가 비어도 돌려준다.
 * 추천 레시피를 추천 순서대로 먼저 주고, 다 보면 나머지를 섞어서 준다. 냉장고가 비면 추천이 없어 모두 섞인다.
 * 추천에서 뺀 레시피와 못 먹는 재료가 든 레시피는 추천과 같은 기준(groupRecipes)으로 빠진다. 사진이 없는 레시피도 뺀다.
 * 화면이 이미 가진 레시피의 번호(seenIds)를 받아 뺀다. 몇 번째부터인지로 받으면, 보는 사이 냉장고나
 * 못 먹는 재료가 바뀌었을 때 순서가 밀려서 본 레시피가 또 나온다.
 */
export async function getDiscoverRecipes(seenIds: readonly number[] = []): Promise<DiscoverResult> {
  const { supabase, userId, input, recipes, recipeIngredientsById } = await loadRecipeData({ forSearch: false });
  const seen = new Set(seenIds);
  const recipeById = new Map(recipes.map((recipe) => [recipe.id, recipe]));
  const seasonings = new Set([...input.basic_seasoning_ids, ...(input.recipe_seasoning_ids ?? [])]);
  const excluded = new Set(input.excluded_ids);

  const { recommended, needs_more } = groupRecipes(input);
  const allowed = new Set([...recommended, ...needs_more].map(({ recipe_id }) => recipe_id));
  const alternative_ingredients: Record<number, string[]> = {};
  const unseen: DiscoverRecipe[] = [];
  for (const { recipe_id } of [...recommended, ...shuffle(needs_more)]) {
    const recipe = recipeById.get(recipe_id);
    if (!recipe?.image_url) continue;
    const rows = recipeIngredientsById.get(recipe_id) ?? [];
    const hasAlternatives = rows.some((item) => item.alternative_group);
    // 다음 페이지가 있는지 확인할 한 장까지 만든다. 대체 재료는 이미 본 카드에도 필요하다.
    const onPage = !seen.has(recipe_id) && unseen.length <= DISCOVER_PAGE_SIZE;
    if (!hasAlternatives && !onPage) continue;
    const names = rows.flatMap((item) => {
      if (item.is_unmatched_seasoning === true) return [];
      if (item.ingredient_id === null) return item.recipe_name?.trim() || item.raw_text?.trim() || [];
      if (excluded.has(item.ingredient_id) || seasonings.has(item.ingredient_id)) return [];
      return input.ingredient_names[item.ingredient_id] ?? [];
    });
    const ingredients = [...new Set(names)];
    if (hasAlternatives) alternative_ingredients[recipe_id] = ingredients;
    if (onPage) unseen.push({ recipe_id, title: recipe.title, image_url: recipe.image_url, ingredients });
  }

  const { data: profile, error } = await supabase.from("profiles").select("onboarded_at").eq("id", userId).maybeSingle();
  // 확인하지 못해도 레시피는 보여 준다. 버튼만 빠지고 다음에 읽을 때 다시 확인한다 (onboarding-gate.tsx와 같은 기준)
  if (error) console.error("레시피 넘겨 보기: 온보딩 여부 확인 실패", error);

  return {
    recipes: unseen.slice(0, DISCOVER_PAGE_SIZE),
    has_more: unseen.length > DISCOVER_PAGE_SIZE,
    hidden_ids: recipes.flatMap(({ id }) => (allowed.has(id) ? [] : [id])),
    alternative_ingredients,
    needs_onboarding: profile?.onboarded_at === null,
  };
}

/** 순서를 섞은 새 배열 (Fisher-Yates) */
function shuffle<T>(items: readonly T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
