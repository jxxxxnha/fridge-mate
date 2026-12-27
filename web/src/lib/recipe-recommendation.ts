import { getExpiryStatus, getTodayKST } from "@/lib/expiry";

// 결정 로그 L2-6. 임박 기준은 expiry.ts의 EXPIRING_DAYS를 그대로 쓴다.
const COVERAGE_WEIGHT = 0.6;
const EXPIRING_WEIGHT = 0.3;
const MISSING_WEIGHT = 0.1;
const MIN_COVERAGE = 0.5;

export type RecommendationInput = {
  inventory: readonly {
    ingredient_id: number;
    quantity: number;
    unit: string;
    expires_at: string | null;
  }[];
  basic_seasoning_ids: readonly number[];
  recipe_seasoning_ids?: readonly number[];
  staple_ids: readonly number[];
  excluded_ids: readonly number[];
  water_ingredient_id: number;
  recipes: readonly {
    recipe_id: number;
    ingredients: readonly {
      ingredient_id: number | null;
      is_optional: boolean;
      recipe_name?: string | null;
      /** recipe_name이 비었을 때 부족한 재료의 이름으로 쓰는 원문 */
      raw_text?: string | null;
      is_unmatched_seasoning?: boolean | null;
      alternative_group?: string | null;
      alternative_group_minimum?: number | null;
    }[];
  }[];
  ingredient_names: Readonly<Record<number, string>>;
};

export type RecommendedRecipe = {
  recipe_id: number;
  score: number;
  coverage: number;
  missing_ingredient_ids: number[];
  missing_unmatched_names: string[];
  missing_alternative_names?: string[];
  uses_expiring_ids: number[];
  reason: string;
};

export type RecommendationResult = { recipes: RecommendedRecipe[] };

/** DB 조회 없이 받은 값만으로 추천한다. today는 같은 입력을 재현할 때 지정한다. */
export function recommendRecipes(
  input: RecommendationInput,
  today: string = getTodayKST(),
): RecommendationResult {
  if (input.inventory.length === 0) return { recipes: [] };

  const basicSeasonings = new Set(input.basic_seasoning_ids);
  const recipeSeasonings = new Set(input.recipe_seasoning_ids ?? []);
  const scoreSeasonings = new Set([...basicSeasonings, ...recipeSeasonings]);
  const staples = new Set(input.staple_ids);
  const excluded = new Set(input.excluded_ids);
  const available = new Set<number>();
  const expiring = new Set<number>();

  for (const item of input.inventory) {
    const status = getExpiryStatus(item.expires_at, today);
    if (status === "expired") continue;
    available.add(item.ingredient_id);
    if (status === "expiring") expiring.add(item.ingredient_id);
  }

  const unmatchedName = (ingredient: RecommendationInput["recipes"][number]["ingredients"][number]) =>
    ingredient.recipe_name?.trim() || ingredient.raw_text?.trim();

  const recipes: RecommendedRecipe[] = [];
  for (const recipe of input.recipes) {
    if (recipe.ingredients.some((ingredient) => ingredient.ingredient_id === null
      && !ingredient.is_optional && ingredient.is_unmatched_seasoning !== true && !unmatchedName(ingredient))) {
      console.warn(`레시피 ${recipe.recipe_id} 건너뜀: 미연결 재료 이름이 없다`);
      continue;
    }
    const linkedIds = recipe.ingredients
      .filter((ingredient) => !ingredient.alternative_group)
      .map((ingredient) => ingredient.ingredient_id)
      .filter((id): id is number => id !== null);
    if (linkedIds.some((id) => excluded.has(id))) continue;

    const alternatives = new Map<string, typeof recipe.ingredients[number][]>();
    for (const ingredient of recipe.ingredients) {
      if (!ingredient.alternative_group || ingredient.is_optional) continue;
      const rows = alternatives.get(ingredient.alternative_group) ?? [];
      rows.push(ingredient);
      alternatives.set(ingredient.alternative_group, rows);
    }
    if ([...alternatives.values()].some((rows) =>
      new Set(rows.filter((row) => row.ingredient_id === null || !excluded.has(row.ingredient_id))
        .map((row) => row.ingredient_id ?? row.recipe_name ?? row.raw_text)).size
      < (rows[0].alternative_group_minimum ?? 1))) continue;

    // 같은 재료가 여러 행에 있어도 한 번만 센다.
    const required = [...new Set(recipe.ingredients
      .filter((ingredient) => !ingredient.is_optional && ingredient.ingredient_id !== null)
      .map((ingredient) => ingredient.ingredient_id as number))];
    const coreUnits = new Map<string, { ids: number[]; names: string[]; group: boolean; minimum: number }>();
    for (const ingredient of recipe.ingredients) {
      if (ingredient.is_optional || ingredient.is_unmatched_seasoning === true
        || (ingredient.ingredient_id !== null && scoreSeasonings.has(ingredient.ingredient_id))) continue;
      const group = ingredient.alternative_group?.trim();
      const key = group ? `group:${group}` : ingredient.ingredient_id !== null
        ? `id:${ingredient.ingredient_id}` : `name:${unmatchedName(ingredient)}`;
      const unit = coreUnits.get(key) ?? { ids: [], names: [], group: Boolean(group), minimum: group ? (ingredient.alternative_group_minimum ?? 1) : 1 };
      if (ingredient.ingredient_id !== null) {
        if (!excluded.has(ingredient.ingredient_id) && !unit.ids.includes(ingredient.ingredient_id)) {
          unit.ids.push(ingredient.ingredient_id);
          unit.names.push(input.ingredient_names[ingredient.ingredient_id] ?? "");
        }
      } else {
        const name = unmatchedName(ingredient)!;
        if (!unit.names.includes(name)) unit.names.push(name);
      }
      coreUnits.set(key, unit);
    }
    if (coreUnits.size === 0) continue;

    const units = [...coreUnits.values()];
    if (units.some((unit) => unit.group &&
      (unit.names.length === 0 || unit.names.some((name) => !name)))) {
      console.warn(`레시피 ${recipe.recipe_id} 건너뜀: 대체 재료 이름이 없다`);
      continue;
    }
    const ownedCount = (unit: typeof units[number]) => Math.min(unit.minimum, unit.ids.filter((id) => available.has(id)).length);
    const owned = units.filter((unit) => ownedCount(unit) > 0);
    const requiredCount = units.reduce((sum, unit) => sum + unit.minimum, 0);
    const coveredCount = units.reduce((sum, unit) => sum + ownedCount(unit), 0);
    const coverage = coveredCount / requiredCount;
    if (coverage < MIN_COVERAGE) continue;

    const missingUnits = units.filter((unit) => ownedCount(unit) < unit.minimum);
    const missingCore = missingUnits.filter((unit) => !unit.group).flatMap((unit) => unit.ids);
    const unmatched = missingUnits.filter((unit) => !unit.group && unit.ids.length === 0)
      .flatMap((unit) => unit.names);
    const missingAlternatives = missingUnits.filter((unit) => unit.group)
      .map((unit) => unit.minimum === 1 ? unit.names.join(" 또는 ") : `${unit.names.join("·")} 중 ${unit.minimum}개`);
    // 체크하지 않았어도 냉장고에 넣어 둔 양념은 있는 것으로 본다 (레시피 상세와 같은 기준).
    const missingSeasonings = required.filter((id) =>
      scoreSeasonings.has(id) && id !== input.water_ingredient_id && !staples.has(id) && !available.has(id));
    const missing_ingredient_ids = [...missingCore, ...missingSeasonings];
    const uses_expiring_ids = [...new Set(owned.flatMap((unit) => unit.ids.filter((id) => expiring.has(id))))];
    // 감점은 0.1 미만으로 제한해, 같은 가진 비율에서는 임박 재료 1개의 가점이 항상 더 크다.
    const missingCount = missingUnits.reduce((sum, unit) => sum + unit.minimum - ownedCount(unit), 0);
    const missingPenalty = MISSING_WEIGHT * missingCount / (missingCount + 1);
    const score = coverage * COVERAGE_WEIGHT
      + (uses_expiring_ids.length > 0 ? EXPIRING_WEIGHT : 0)
      - missingPenalty;
    // 부족한 재료 이름은 추천 이유와 화면 목록에 쓴다. 이름이 빠진 레시피는 이 레시피만 건너뛰고,
    // 나머지 추천은 그대로 돌려준다.
    const unnamed = missing_ingredient_ids.filter((id) => !input.ingredient_names[id]);
    if (unnamed.length > 0) {
      console.warn(`레시피 ${recipe.recipe_id} 건너뜀: 재료 ${unnamed.join(", ")}의 이름이 없다`);
      continue;
    }
    const missingNames = missingCore.map((id) => input.ingredient_names[id]);
    const allMissingNames = [...missingNames, ...unmatched, ...missingAlternatives];
    const names = allMissingNames.length > 0 ? `(${allMissingNames.join(", ")})` : "";

    recipes.push({
      recipe_id: recipe.recipe_id,
      score: Math.round(score * 100) / 100,
      coverage: Math.round(coverage * 100) / 100,
      missing_ingredient_ids,
      missing_unmatched_names: unmatched,
      ...(missingAlternatives.length > 0 ? { missing_alternative_names: missingAlternatives } : {}),
      uses_expiring_ids,
      reason: `임박 재료 ${uses_expiring_ids.length}개 활용 · 부족 재료 ${missingCount}개${names}`,
    });
  }

  recipes.sort((a, b) => b.score - a.score
    || countCoreMissing(a, scoreSeasonings) - countCoreMissing(b, scoreSeasonings)
    || a.recipe_id - b.recipe_id);
  return { recipes };
}

function countCoreMissing(recipe: RecommendedRecipe, basicSeasonings: Set<number>): number {
  return recipe.missing_ingredient_ids.filter((id) => !basicSeasonings.has(id)).length
    + recipe.missing_unmatched_names.length + (recipe.missing_alternative_names?.length ?? 0);
}
