import { getExpiryStatus, getTodayKST } from "@/lib/expiry";

// 점수식과 순위는 설계 문서 6-5. 임박 기준은 expiry.ts의 EXPIRING_DAYS를 그대로 쓴다.
// 1순위: 필수 재료를 모두 가진 레시피
const READY_WEIGHTS = { support: 0.6, expiringCore: 0.3, expiringSupport: 0.1 };
// 2순위: 필수 재료가 하나 부족한 레시피
const ONE_MISSING_WEIGHTS = { core: 0.55, support: 0.05, expiring: 0.3 };
const MISSING_WEIGHT = 0.1;
const MIN_COVERAGE = 0.5;
/** 2순위에서 부족한 보조 재료가 이 수 이하면 먼저 보여 주고, 넘으면 추가 후보로 둔다 */
const MAX_MISSING_SUPPORT = 3;
/** 추천 목록을 열었을 때 바로 보여 줄 최소 레시피 수. 전체 개수를 제한하지는 않는다 */
const MIN_FIRST_RECIPES = 5;

export type RecommendationInput = {
  inventory: readonly {
    ingredient_id: number;
    /** 추천은 재료가 있는지만 보고 수량은 보지 않는다. 모르면 null */
    quantity: number | null;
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
      /** 필수(core)와 보조(support). 아직 판정하지 않은 null은 필수로 센다 */
      ingredient_role?: string | null;
      alternative_group?: string | null;
      alternative_group_minimum?: number | null;
    }[];
  }[];
  ingredient_names: Readonly<Record<number, string>>;
};

/**
 * 추천 순위. 1은 필수 재료를 모두 가진 레시피, 2는 필수 재료가 하나 부족한 레시피,
 * 3은 2와 같지만 보조 재료가 4개 이상 부족한 추가 후보다. 추천 조건을 통과하지 못하면 null이다.
 */
export type RecommendationTier = 1 | 2 | 3 | null;

export type RecommendedRecipe = {
  recipe_id: number;
  tier: RecommendationTier;
  score: number;
  /** 필수 재료 중 가진 비율 */
  coverage: number;
  /** 부족한 필수 재료 수와 보조 재료 수. 양념은 세지 않는다 */
  missing_core_count: number;
  missing_support_count: number;
  /** 부족한 재료 전체. 필수, 보조, 양념 순서다 */
  missing_ingredient_ids: number[];
  missing_unmatched_names: string[];
  /** 위 두 목록 중 보조 재료 */
  missing_support_ids: number[];
  missing_support_names: string[];
  missing_alternative_names?: string[];
  /** 가진 재료. 필수, 보조 순서이고 양념은 넣지 않는다 */
  owned_ingredient_ids: number[];
  uses_expiring_ids: number[];
  reason: string;
};

export type RecommendationResult = { recipes: RecommendedRecipe[] };

/** 레시피를 추천 조건(부족한 필수 재료가 없거나, 절반 이상 갖고 하나만 부족)으로 나눈 두 묶음. 제외 재료가 든 레시피는 어느 쪽에도 없다 */
export type GroupedRecipes = {
  /** 조건을 통과한 레시피. 1순위, 2순위, 추가 후보 순서다. recommendRecipes()의 결과와 같다 */
  recommended: RecommendedRecipe[];
  /** 조건을 통과하지 못한 레시피. 부족한 재료가 적은 순서다 */
  needs_more: RecommendedRecipe[];
};

/** 레시피 하나를 냉장고와 비교한 값. 추천 조건을 통과했는지는 따지지 않는다 */
export type ComparedRecipe = {
  recipe: RecommendedRecipe;
  /** 화면용으로 반올림하기 전의 점수. 순서는 이 값으로 정한다 */
  score: number;
  /** 양념을 뺀 필수 재료 수. 사전에 연결되지 않은 재료도 센다. 0이면 비교할 재료가 없는 레시피라 추천에서 뺀다 */
  core_count: number;
};

type RecipeInput = RecommendationInput["recipes"][number];

/** DB 조회 없이 받은 값만으로 추천한다. today는 같은 입력을 재현할 때 지정한다. */
export function recommendRecipes(
  input: RecommendationInput,
  today: string = getTodayKST(),
): RecommendationResult {
  if (input.inventory.length === 0) return { recipes: [] };
  return { recipes: groupRecipes(input, today).recommended };
}

/** 추천할 레시피와 재료가 더 필요한 레시피를 나눠 돌려준다. */
export function groupRecipes(
  input: RecommendationInput,
  today: string = getTodayKST(),
): GroupedRecipes {
  const excluded = new Set(input.excluded_ids);
  const compare = createRecipeComparer(input, today, input.excluded_ids);
  const recommended: ComparedRecipe[] = [];
  const needsMore: ComparedRecipe[] = [];

  for (const recipe of input.recipes) {
    if (recipe.ingredients.some(({ ingredient_id, alternative_group }) =>
      !alternative_group && ingredient_id !== null && excluded.has(ingredient_id))) continue;
    const groups = new Map<string, typeof recipe.ingredients[number][]>();
    for (const row of recipe.ingredients) {
      if (!row.alternative_group || row.is_optional) continue;
      const members = groups.get(row.alternative_group) ?? [];
      members.push(row);
      groups.set(row.alternative_group, members);
    }
    if ([...groups.values()].some((members) =>
      new Set(members.filter((row) => row.ingredient_id === null || !excluded.has(row.ingredient_id))
        .map((row) => row.ingredient_id ?? row.recipe_name ?? row.raw_text)).size
      < (members[0].alternative_group_minimum ?? 1))) continue;
    const compared = compare(recipe);
    if (!compared || compared.core_count === 0) continue;
    (compared.recipe.tier !== null ? recommended : needsMore).push(compared);
  }

  recommended.sort(byTier);
  needsMore.sort(byFewestMissing);
  return {
    recommended: recommended.map(({ recipe }) => recipe),
    needs_more: needsMore.map(({ recipe }) => recipe),
  };
}

/** 순위가 먼저다. 1·2순위는 점수가 높은 순서, 추가 후보는 부족한 보조 재료가 적은 순서로 놓는다. */
function byTier(a: ComparedRecipe, b: ComparedRecipe): number {
  const byScore = b.score - a.score;
  const bySupport = a.recipe.missing_support_count - b.recipe.missing_support_count;
  return (a.recipe.tier ?? 0) - (b.recipe.tier ?? 0)
    || (a.recipe.tier === 3 ? bySupport || byScore : byScore || bySupport)
    || a.recipe.recipe_id - b.recipe.recipe_id;
}

/**
 * 추천 결과를 화면의 두 영역으로 나누고, 둘째 영역에서 몇 개를 보여 줄지 정한다. 순서는 바꾸지 않는다.
 * 1순위가 5개 이상이면 둘째 영역은 접어 둔다. 5개 미만이면 2순위를 펼치고, 그래도 합쳐서 5개가 안 되면 추가 후보로 채운다.
 */
export function splitByTier<T extends { tier: RecommendationTier }>(recipes: readonly T[]) {
  const ready = recipes.filter(({ tier }) => tier === 1);
  const few = recipes.filter(({ tier }) => tier === 2);
  const extra = recipes.filter(({ tier }) => tier === 3);
  const filled = Math.max(few.length, Math.min(few.length + extra.length, MIN_FIRST_RECIPES - ready.length));
  return {
    ready,
    one_missing: [...few, ...extra],
    /** 둘째 영역에서 처음에 보이는 수. 0이면 접혀 있다 */
    initial_count: ready.length >= MIN_FIRST_RECIPES ? 0 : filled,
    /** 접힌 영역을 처음 펼쳤을 때 보이는 수. 2순위가 없으면 0이고, 화면이 정한 만큼 추가 후보를 연다 */
    priority_count: few.length,
  };
}

/** 카드에 보이는 부족한 재료 수. 양념과 사전에 연결되지 않은 재료도 센다 */
function countMissing(recipe: RecommendedRecipe): number {
  return recipe.missing_ingredient_ids.length + recipe.missing_unmatched_names.length
    + (recipe.missing_alternative_names?.length ?? 0);
}

/**
 * 부족한 재료가 적은 순서. 재료가 더 필요한 레시피와 검색 결과에 쓴다.
 * 부족한 필수 재료 수가 같으면 카드에 보이는 부족한 재료(양념 포함)가 적은 것부터 놓는다.
 */
export function byFewestMissing(a: ComparedRecipe, b: ComparedRecipe): number {
  return a.recipe.missing_core_count - b.recipe.missing_core_count
    || countMissing(a.recipe) - countMissing(b.recipe)
    || b.score - a.score
    || a.recipe.recipe_id - b.recipe.recipe_id;
}

/**
 * 레시피를 냉장고와 비교해 부족한 재료와 점수를 구하는 함수를 만든다.
 * 제외 재료는 냉장고에 있어도 없는 것으로 보고, 대체 그룹에서는 후보에서 뺀다 (레시피 상세와 같은 기준).
 * 제외 재료가 든 레시피를 뺄지와 추천 조건은 부르는 쪽에서 정한다.
 * 부족한 재료의 이름을 모르는 레시피는 null이다.
 */
export function createRecipeComparer(
  input: Omit<RecommendationInput, "excluded_ids" | "recipes">,
  today: string = getTodayKST(),
  excludedIds: readonly number[] = [],
): (recipe: RecipeInput) => ComparedRecipe | null {
  const scoreSeasonings = new Set([...input.basic_seasoning_ids, ...(input.recipe_seasoning_ids ?? [])]);
  const staples = new Set(input.staple_ids);
  const excluded = new Set(excludedIds);
  const available = new Set<number>();
  const expiring = new Set<number>();

  for (const item of input.inventory) {
    const status = getExpiryStatus(item.expires_at, today);
    if (status === "expired" || excluded.has(item.ingredient_id)) continue;
    available.add(item.ingredient_id);
    if (status === "expiring") expiring.add(item.ingredient_id);
  }

  const unmatchedName = (ingredient: RecipeInput["ingredients"][number]) =>
    ingredient.recipe_name?.trim() || ingredient.raw_text?.trim();
  const isExcludedAlternative = (ingredient: RecipeInput["ingredients"][number]) =>
    Boolean(ingredient.alternative_group?.trim()) && ingredient.ingredient_id !== null
      && excluded.has(ingredient.ingredient_id);

  return (recipe) => {
    if (recipe.ingredients.some((ingredient) => ingredient.ingredient_id === null
      && !ingredient.is_optional && ingredient.is_unmatched_seasoning !== true && !unmatchedName(ingredient))) {
      console.warn(`레시피 ${recipe.recipe_id} 건너뜀: 미연결 재료 이름이 없다`);
      return null;
    }
    // 같은 재료가 여러 행에 있어도 한 번만 센다.
    // 계산에서 빼기로 한 재료(맛술)는 사용자가 직접 추가해 번호가 이어졌어도 빼고 센다 (#303).
    const required = [...new Set(recipe.ingredients
      .filter((ingredient) => !ingredient.is_optional && ingredient.ingredient_id !== null
        && ingredient.is_unmatched_seasoning !== true && !isExcludedAlternative(ingredient))
      .map((ingredient) => ingredient.ingredient_id as number))];
    const isSupport = (ingredient: typeof recipe.ingredients[number]) =>
      ingredient.ingredient_role === "support" && !ingredient.alternative_group?.trim();
    const supportUnits = new Map<string, { id: number | null; name: string }>();
    const coreUnits = new Map<string, { ids: number[]; names: string[]; group: boolean; minimum: number }>();
    for (const ingredient of recipe.ingredients) {
      if (ingredient.is_optional || ingredient.is_unmatched_seasoning === true
        || (ingredient.ingredient_id !== null && scoreSeasonings.has(ingredient.ingredient_id))
        || isExcludedAlternative(ingredient)) continue;
      const group = ingredient.alternative_group?.trim();
      const key = group ? `group:${group}` : ingredient.ingredient_id !== null
        ? `id:${ingredient.ingredient_id}` : `name:${unmatchedName(ingredient)}`;
      if (isSupport(ingredient)) {
        supportUnits.set(key, { id: ingredient.ingredient_id, name: unmatchedName(ingredient) ?? "" });
        continue;
      }
      const unit = coreUnits.get(key) ?? { ids: [], names: [], group: Boolean(group), minimum: group ? (ingredient.alternative_group_minimum ?? 1) : 1 };
      if (ingredient.ingredient_id !== null) {
        if (!unit.ids.includes(ingredient.ingredient_id)) {
          unit.ids.push(ingredient.ingredient_id);
          unit.names.push(input.ingredient_names[ingredient.ingredient_id] ?? "");
        }
      } else {
        const name = unmatchedName(ingredient)!;
        if (!unit.names.includes(name)) unit.names.push(name);
      }
      coreUnits.set(key, unit);
    }
    const units = [...coreUnits.values()];
    // 같은 재료가 필수와 보조에 모두 있으면 필수로만 센다
    const coreIds = new Set(units.flatMap((unit) => unit.ids));
    const support = [...supportUnits].filter(([key, { id }]) => !coreUnits.has(key) && (id === null || !coreIds.has(id)))
      .map(([, unit]) => unit);
    if (units.some((unit) => unit.group &&
      (unit.names.length === 0 || unit.names.some((name) => !name)))) {
      console.warn(`레시피 ${recipe.recipe_id} 건너뜀: 대체 재료 이름이 없다`);
      return null;
    }
    const ownedCount = (unit: typeof units[number]) => Math.min(unit.minimum, unit.ids.filter((id) => available.has(id)).length);
    const owned = units.filter((unit) => ownedCount(unit) > 0);
    const requiredCount = units.reduce((sum, unit) => sum + unit.minimum, 0);
    const coveredCount = units.reduce((sum, unit) => sum + ownedCount(unit), 0);
    const coverage = requiredCount > 0 ? coveredCount / requiredCount : 0;
    const core_count = requiredCount;

    const missingUnits = units.filter((unit) => ownedCount(unit) < unit.minimum);
    const missingCore = missingUnits.filter((unit) => !unit.group).flatMap((unit) => unit.ids);
    const unmatched = missingUnits.filter((unit) => !unit.group && unit.ids.length === 0)
      .flatMap((unit) => unit.names);
    const missingAlternatives = missingUnits.filter((unit) => unit.group)
      .map((unit) => unit.minimum === 1 ? unit.names.join(" 또는 ") : `${unit.names.join("·")} 중 ${unit.minimum}개`);
    // 체크하지 않았어도 냉장고에 넣어 둔 양념은 있는 것으로 본다 (레시피 상세와 같은 기준).
    const missingSeasonings = required.filter((id) =>
      scoreSeasonings.has(id) && id !== input.water_ingredient_id && !staples.has(id) && !available.has(id));
    const missingSupport = support.filter(({ id }) => id === null || !available.has(id));
    const missing_support_ids = missingSupport.flatMap(({ id }) => id === null ? [] : [id]);
    const missing_support_names = missingSupport.flatMap(({ id, name }) => id === null ? [name] : []);
    const missing_ingredient_ids = [...missingCore, ...missing_support_ids, ...missingSeasonings];
    const owned_ingredient_ids = [...new Set([
      ...owned.flatMap((unit) => unit.ids.filter((id) => available.has(id))),
      ...support.flatMap(({ id }) => id !== null && available.has(id) ? [id] : []),
    ])];
    const expiringCore = [...new Set(owned.flatMap((unit) => unit.ids.filter((id) => expiring.has(id))))];
    const expiringSupport = support.flatMap(({ id }) => id !== null && expiring.has(id) ? [id] : []);
    const uses_expiring_ids = [...expiringCore, ...expiringSupport];

    const missingCount = missingUnits.reduce((sum, unit) => sum + unit.minimum - ownedCount(unit), 0);
    // 필수 재료가 없는 레시피는 가진 비율이 0이라 순위도 없다
    const tier = missingCount > 1 || coverage < MIN_COVERAGE ? null
      : missingCount === 0 ? 1
        : missingSupport.length <= MAX_MISSING_SUPPORT ? 2 : 3;
    // 보조 재료가 없는 레시피는 보조 재료를 모두 가진 것으로 본다
    const supportCoverage = support.length > 0 ? 1 - missingSupport.length / support.length : 1;
    const rawScore = missingCount === 0
      ? READY_WEIGHTS.support * supportCoverage
        + (expiringCore.length > 0 ? READY_WEIGHTS.expiringCore : 0)
        + (expiringSupport.length > 0 ? READY_WEIGHTS.expiringSupport : 0)
        - missingPenalty(missingSupport.length)
      : ONE_MISSING_WEIGHTS.core * coverage
        + ONE_MISSING_WEIGHTS.support * supportCoverage
        + (uses_expiring_ids.length > 0 ? ONE_MISSING_WEIGHTS.expiring : 0)
        - missingPenalty(missingCount);
    // 소수 계산 오차로 같은 점수가 갈리지 않게 한다
    const score = Math.round(rawScore * 1e9) / 1e9;
    // 부족한 재료 이름은 추천 이유와 화면 목록에 쓴다. 이름이 빠진 레시피는 이 레시피만 건너뛰고,
    // 나머지 추천은 그대로 돌려준다.
    const unnamed = missing_ingredient_ids.filter((id) => !input.ingredient_names[id]);
    if (unnamed.length > 0) {
      console.warn(`레시피 ${recipe.recipe_id} 건너뜀: 재료 ${unnamed.join(", ")}의 이름이 없다`);
      return null;
    }
    const missingNames = missingCore.map((id) => input.ingredient_names[id]);
    const allMissingNames = [...missingNames, ...unmatched, ...missingAlternatives];
    const supportNames = missingSupport.map(({ id, name }) => id === null ? name : input.ingredient_names[id]);
    const listed = (names: string[]) => names.length > 0 ? `(${names.join(", ")})` : "";

    return {
      recipe: {
        recipe_id: recipe.recipe_id,
        tier,
        score: Math.round(score * 100) / 100,
        coverage: Math.round(coverage * 100) / 100,
        missing_core_count: missingCount,
        missing_support_count: missingSupport.length,
        missing_ingredient_ids,
        missing_unmatched_names: [...unmatched, ...missing_support_names],
        missing_support_ids,
        missing_support_names,
        ...(missingAlternatives.length > 0 ? { missing_alternative_names: missingAlternatives } : {}),
        owned_ingredient_ids,
        uses_expiring_ids,
        reason: `임박 재료 ${uses_expiring_ids.length}개 활용 · 필수 재료 ${missingCount}개 부족${listed(allMissingNames)}`
          + ` · 보조 재료 ${missingSupport.length}개 부족${listed(supportNames)}`,
      },
      score,
      core_count,
    };
  };
}

/** 부족한 재료 감점. 개수가 늘어도 0.1을 넘지 않는다 */
function missingPenalty(count: number): number {
  return MISSING_WEIGHT * count / (count + 1);
}
