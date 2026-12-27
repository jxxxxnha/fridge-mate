import "server-only";
import { APP_NAME } from "@/lib/app-info";

import { resolveExcludedIds } from "@/lib/excluded-groups";
import { formatAmount, roundAmount } from "@/lib/cooking-amount";
import { getExpiryStatus, getTodayKST } from "@/lib/expiry";
import { toRecipeSnsDetail, type RecipeSnsDetail } from "@/lib/recipe-social";
import { convertToBase, type UnitConversion } from "@/lib/units";
import { createClient } from "@/lib/supabase/server";

export type DetailIngredient = {
  id: number;
  name: string;
  rawText: string;
  optional: boolean;
  needed: string | null;
  held: string | null;
  /** unlisted는 사전에 없는 부족한 재료, unknown은 추천 카드가 세지 않는 재료(맛술)다 */
  state: "enough" | "short" | "present" | "staple" | "water" | "missing" | "unlisted" | "unknown";
};

export type RecipeDetail = {
  title: string;
  imageUrl: string | null;
  /** SNS 레시피의 채널명과 원본 영상 링크. 식약처 레시피는 null이다 */
  sns: RecipeSnsDetail | null;
  servings: number | null;
  /** 화면에 보여 줄 출처 이름. 팀이 직접 쓴 레시피는 DB에 `team`으로 있어서 앱 이름으로 바꾼다 */
  source: string | null;
  steps: string[];
  have: DetailIngredient[];
  missing: DetailIngredient[];
  unknown: DetailIngredient[];
  cookingIngredients: CookingIngredient[];
  /** 양념·소스가 들어간다. 요리해도 냉장고에서 빼지 않는다 */
  hasSeasoning: boolean;
};

type CookingIngredientBase = {
  ingredientId: number;
  name: string;
  /** 레시피에 적힌 양. 적혀 있지 않으면 null */
  recipeAmount: string | null;
};

/** 사용량 확인 창의 재료 한 줄 */
export type CookingIngredient =
  // 레시피와 재고의 단위를 서로 바꿀 수 있어 쓴 만큼만 뺀다. 양은 모두 unit으로 센다
  | (CookingIngredientBase & {
      mode: "quantity";
      unit: string;
      /** 레시피 기준 양 */
      quantity: number;
      /** 보유량 합계 */
      held: number;
      /** 재고 줄별 양. 요리 완료가 빼는 순서(소비기한이 빠른 것부터)다 */
      stocks: number[];
    })
  // 단위를 바꿀 수 없거나(2봉에서 100g) 수량이 없는 재고가 있어 전부 쓰거나 안 쓴 것으로만 처리한다
  | (CookingIngredientBase & {
      mode: "all";
      /** 보유량. 수량이 있는 재고만 더하고, 모두 수량이 없으면 null */
      heldAmount: string | null;
      stockCount: number;
    });

export class RecipeDetailUnauthorizedError extends Error {}

function amount(quantity: number | null, unit: string | null) {
  return quantity == null ? null : formatAmount(quantity, unit ?? "");
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

/** 단위가 같은 것끼리 더해서 적는다: `1½봉`, `1봉, 200g`. 수량이 없는 것은 빼고, 모두 없으면 null이다 */
function sumByUnit(items: readonly RecipeRow[]) {
  const totals = new Map<string, number>();
  for (const { quantity, unit } of items) {
    if (quantity !== null) totals.set(unit ?? "", (totals.get(unit ?? "") ?? 0) + quantity);
  }
  if (totals.size === 0) return null;
  return Array.from(totals, ([unit, quantity]) => formatAmount(quantity, unit)).join(", ");
}

type StockRow = { id: number; quantity: number | null; unit: string; expires_at: string | null };
type RecipeRow = { quantity: number | null; unit: string | null };

// 한 재료가 레시피에 여러 번 나오면 합쳐서 한 줄로 만든다
function toCookingIngredient(
  ingredient: { id: number; name: string },
  recipeRows: readonly RecipeRow[],
  stock: readonly StockRow[],
  conversions: readonly UnitConversion[],
): CookingIngredient {
  const toBase = (item: RecipeRow) => convertToBase({ ingredientId: ingredient.id, ...item }, conversions);
  const written = recipeRows.flatMap(({ quantity, unit }) => (quantity === null ? [] : [{ quantity, unit: unit ?? "" }]));
  const recipeText = sumByUnit(written);
  const base = { ingredientId: ingredient.id, name: ingredient.name };

  const neededBases = recipeRows.map(toBase);
  const heldBases = stock.map(toBase);
  const converted = [...neededBases, ...heldBases].flatMap((item) => (item.status === "converted" ? [item] : []));
  const baseUnit = converted[0]?.unit;
  const canConvert =
    converted.length === neededBases.length + heldBases.length && converted.every((item) => item.unit === baseUnit);

  // 재고 단위가 모두 같으면 그 단위로, 섞여 있으면 기준 단위(g·ml·개)로 보여 준다
  const sameUnit = stock.every((item) => item.unit === stock[0].unit);
  const unit = sameUnit ? stock[0].unit : baseUnit;
  const one = sameUnit ? toBase({ quantity: 1, unit: stock[0].unit }) : null;
  const factor = one === null ? 1 : one.status === "converted" ? one.quantity : 0;
  if (!canConvert || !unit || factor <= 0) {
    return { ...base, mode: "all", recipeAmount: recipeText, heldAmount: sumByUnit(stock), stockCount: stock.length };
  }

  const quantity = sum(converted.slice(0, neededBases.length).map((item) => item.quantity)) / factor;
  // 수량이 없는 재고는 환산되지 않아 위에서 이미 갈렸다. 여기 오는 재고는 모두 수량이 있다
  const stocks = sameUnit
    ? stock.flatMap((item) => item.quantity ?? [])
    : converted.slice(neededBases.length).map((item) => roundAmount(item.quantity));
  const shown = formatAmount(quantity, unit);
  return {
    ...base,
    mode: "quantity",
    unit,
    quantity,
    held: roundAmount(sum(stocks)),
    stocks,
    // 레시피에 적힌 양을 앞에 쓰고, 재고 단위로 바꾼 양을 괄호로 덧붙인다: `100g(0.33모)`
    recipeAmount: written.every((item) => item.unit === unit) ? shown : `${recipeText}(${shown})`,
  };
}

// 원본 데이터의 조리 순서 17개는 마침표 뒤에 각주 글자가 붙어 있다 ("볶는다.a"). 저장된 원문은 두고 화면에서만 뺀다
function cleanStep(step: string) {
  return step.trim().replace(/([.!?)])\s*[a-z]$/, "$1");
}

export async function getRecipeDetail(id: number): Promise<RecipeDetail | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new RecipeDetailUnauthorizedError("로그인 필요");

  // 재료 사전과 환산표는 이 레시피에 쓰인 재료만 함께 읽는다. 표 전체를 읽으면 1000행에서 잘린다.
  const [recipeResult, initialRowsResult, linksResult, inventoryResult, prefsResult, groupsResult] = await Promise.all([
    supabase.from("recipes")
      .select("title, image_url, servings, steps, source, source_id, social:recipe_social_metadata(video_url, channel_name, is_video_active)")
      .eq("id", id).maybeSingle(),
    supabase.from("recipe_ingredients")
      .select("id, ingredient_id, raw_text, quantity, unit, is_optional, is_unmatched_seasoning, alternative_group, alternative_group_minimum, ingredient:ingredients(id, name, category, is_basic_seasoning, is_always_available, ingredient_unit_conversions(ingredient_id, unit, amount, base_unit))")
      .eq("recipe_id", id).order("id"),
    // 사전에 없는 재료 가운데 내가 추가한 재료와 이름이 같은 것 (#303)
    supabase.from("my_recipe_ingredient_links").select("recipe_ingredient_id, ingredient_id, name, category").eq("recipe_id", id),
    // 요리 완료(complete_cooking)가 재고를 빼는 순서로 읽는다
    supabase.from("inventory").select("id, ingredient_id, quantity, unit, expires_at").eq("user_id", user.id).eq("status", "active")
      .order("expires_at", { ascending: true, nullsFirst: false }).order("id"),
    supabase.from("user_ingredient_prefs").select("ingredient_id, kind").eq("user_id", user.id),
    // 못 먹는 재료로 고른 묶음 (#285)
    supabase.from("user_excluded_groups").select("group_key, off_ingredient_ids").eq("user_id", user.id),
  ]);
  const missingRoleColumns = initialRowsResult.error?.code === "42703"
    && initialRowsResult.error.message.includes("alternative_group");
  const legacyRowsResult = missingRoleColumns
    ? await supabase.from("recipe_ingredients")
      .select("id, ingredient_id, raw_text, quantity, unit, is_optional, is_unmatched_seasoning, ingredient:ingredients(id, name, category, is_basic_seasoning, is_always_available, ingredient_unit_conversions(ingredient_id, unit, amount, base_unit))")
      .eq("recipe_id", id).order("id")
    : null;
  const rowsResult = legacyRowsResult ?? initialRowsResult;
  const error = recipeResult.error ?? rowsResult.error ?? linksResult.error ?? inventoryResult.error ?? prefsResult.error ?? groupsResult.error;
  if (error) throw new Error("레시피 상세 조회 실패", { cause: error });
  const recipe = recipeResult.data;
  if (!recipe) return null;

  const links = new Map((linksResult.data ?? []).map((link) => [link.recipe_ingredient_id, link]));
  const rows = (rowsResult.data ?? []).map((source) => {
    const row = { ...source,
      alternative_group: "alternative_group" in source ? source.alternative_group as string | null : null,
      alternative_group_minimum: "alternative_group_minimum" in source ? source.alternative_group_minimum as number | null : null,
    };
    const link = row.ingredient_id === null ? links.get(row.id) : undefined;
    if (!link || link.ingredient_id === null || link.name === null || link.category === null) return row;
    // 추가한 재료는 기본 양념이 될 수 없고 환산표도 없다
    const ingredient = {
      id: link.ingredient_id, name: link.name, category: link.category,
      is_basic_seasoning: false, is_always_available: false, ingredient_unit_conversions: [],
    };
    return { ...row, ingredient_id: link.ingredient_id, ingredient };
  });
  const staples = new Set((prefsResult.data ?? []).filter((item) => item.kind === "staple").map((item) => item.ingredient_id));
  // 추천과 같이 하나씩 고른 재료와 고른 묶음을 합친다. 묶음은 이 레시피에 든 재료 가운데서만 푼다
  const excluded = new Set(resolveExcludedIds(
    (prefsResult.data ?? []).filter((item) => item.kind === "excluded").map((item) => item.ingredient_id),
    groupsResult.data ?? [],
    rows.flatMap((row) => row.ingredient ?? []),
  ));
  const conversions = rows.flatMap((row) => row.ingredient?.ingredient_unit_conversions ?? []) as UnitConversion[];
  const today = getTodayKST();
  // 추천 계산과 같은 기준으로, 소비기한이 지난 재료는 가진 것으로 세지 않는다.
  const inventory = (inventoryResult.data ?? []).filter((item) => getExpiryStatus(item.expires_at, today) !== "expired");
  const have: DetailIngredient[] = [];
  const missing: DetailIngredient[] = [];
  const unknown: DetailIngredient[] = [];
  /** 요리하면 냉장고에서 빼는 재료: 갖고 있는 주재료. 선택 재료와 양념은 빼지 않는다 */
  const cooking = new Map<number, { ingredient: { id: number; name: string }; rows: RecipeRow[]; stock: StockRow[] }>();
  let hasSeasoning = false;

  for (const row of rows) {
    const ingredient = row.ingredient;
    const base = { id: row.id, name: ingredient?.name ?? row.raw_text, rawText: row.raw_text, optional: row.is_optional, needed: amount(row.quantity, row.unit), held: null };
    // 추천 카드와 같은 기준이다. 사전에 없는 재료는 부족한 재료로 보고, 카드가 세지 않는 재료(맛술)만 따로 둔다
    const uncounted = row.is_unmatched_seasoning === true;
    if (ingredient && excluded.has(ingredient.id)) {
      if (!row.alternative_group) missing.push({ ...base, state: "missing" });
      continue;
    }
    if (!ingredient) {
      if (uncounted) unknown.push({ ...base, state: "unknown" });
      else missing.push({ ...base, state: "unlisted" });
      continue;
    }
    if (ingredient.is_always_available) {
      have.push({ ...base, state: "water" });
      continue;
    }
    if (ingredient.category === "sauce") hasSeasoning = true;
    if (ingredient.is_basic_seasoning && staples.has(ingredient.id)) {
      have.push({ ...base, state: "staple" });
      continue;
    }
    const stock = inventory.filter((item) => item.ingredient_id === ingredient.id);
    if (stock.length === 0) {
      // 직접 추가한 맛술이 냉장고에 없을 때도 카드에는 부족으로 나오지 않는다
      if (uncounted) unknown.push({ ...base, state: "unknown" });
      else missing.push({ ...base, state: "missing" });
      continue;
    }
    if (!row.is_optional && ingredient.category !== "sauce") {
      const previous = cooking.get(ingredient.id);
      if (previous) previous.rows.push(row);
      else cooking.set(ingredient.id, { ingredient, rows: [row], stock });
    }
    // 양념·소스는 보유 여부만 판단한다. 주재료의 환산 불가 행과 수량이 없는 재고도 보유 여부만 보여 준다.
    if (ingredient.category === "sauce" || row.quantity == null) {
      have.push({ ...base, state: "present" });
      continue;
    }
    const required = convertToBase({ ingredientId: ingredient.id, quantity: row.quantity, unit: row.unit }, conversions);
    // 같은 재료가 여러 조리 단계에 나오면 레시피 전체 필요량을 합쳐 판정한다.
    const repeated = rows.filter((item) => !item.is_optional && !item.alternative_group
      && item.ingredient_id === ingredient.id && item.quantity !== null && item.unit !== null);
    const repeatedAmounts = repeated.map((item) => convertToBase({ ingredientId: ingredient.id,
      quantity: item.quantity!, unit: item.unit! }, conversions));
    const totalRequired = repeated.length > 1 && required.status === "converted"
      && repeatedAmounts.every((item) => item.status === "converted" && item.unit === required.unit)
      ? sum(repeatedAmounts.map((item) => item.status === "converted" ? item.quantity : 0))
      : required.status === "converted" ? required.quantity : null;
    const held = stock.map((item) => convertToBase({ ingredientId: ingredient.id, quantity: item.quantity, unit: item.unit }, conversions));
    if (required.status !== "converted" || held.some((item) => item.status !== "converted" || item.unit !== required.unit)) {
      have.push({ ...base, state: "present" });
      continue;
    }
    const total = held.reduce((total, item) => total + (item.status === "converted" ? item.quantity : 0), 0);
    // 레시피와 재고의 단위가 같으면 그대로 견준다 (필요 ½개 · 보유 1개).
    // 다르면 같은 기준 단위로 바꾸고, 레시피에 적힌 양은 괄호로 덧붙인다 (필요 100g(½개) · 보유 80g).
    const sameUnit = stock.every((item) => item.unit === row.unit);
    const neededBase = amount(required.quantity, required.unit);
    const detail = sameUnit
      ? { ...base, held: amount(sum(stock.flatMap((item) => item.quantity ?? [])), row.unit) }
      : {
          ...base,
          needed: row.unit === required.unit ? neededBase : `${neededBase}(${base.needed})`,
          held: amount(total, required.unit),
        };
    if (total >= (totalRequired ?? required.quantity)) have.push({ ...detail, state: "enough" });
    else missing.push({ ...detail, state: "short" });
  }

  // 대체 그룹은 원문 양을 보존해 한 줄로 묶고, 하나라도 보유하면 그룹 전체를 보유로 표시한다.
  const alternatives = new Map<string, typeof rows>();
  for (const row of rows) {
    if (!row.alternative_group || (row.ingredient_id !== null && excluded.has(row.ingredient_id))) continue;
    const members = alternatives.get(row.alternative_group) ?? [];
    members.push(row);
    alternatives.set(row.alternative_group, members);
  }
  const groupedIds = new Set<number>();
  const groupHave: DetailIngredient[] = [];
  const groupMissing: DetailIngredient[] = [];
  const groupUnknown: DetailIngredient[] = [];
  for (const members of alternatives.values()) {
    const minimum = members[0].alternative_group_minimum ?? 1;
    const owned = new Set(members.filter((row) => have.some((item) => item.id === row.id))
      .map((row) => row.ingredient_id ?? row.raw_text)).size;
    const uncertain = new Set(members.filter((row) => unknown.some((item) => item.id === row.id))
      .map((row) => row.ingredient_id ?? row.raw_text)).size;
    members.forEach((row) => groupedIds.add(row.id));
    const item: DetailIngredient = {
      id: members[0].id,
      name: minimum === 1 ? members.map((row) => row.ingredient?.name ?? row.raw_text).join(" 또는 ")
        : `${members.map((row) => row.ingredient?.name ?? row.raw_text).join("·")} 중 ${minimum}개`,
      rawText: `${members.map((row) => row.raw_text).join(" 또는 ")}${minimum > 1 ? ` (${members.length}종 중 ${minimum}종 필요)` : ""}`,
      optional: false,
      needed: null,
      held: null,
      state: "missing",
    };
    if (owned >= minimum) groupHave.push({ ...item, state: "present" });
    else if (owned + uncertain >= minimum) groupUnknown.push({ ...item, state: "unknown" });
    else groupMissing.push(item);
  }

  return {
    title: recipe.title,
    imageUrl: recipe.image_url,
    sns: toRecipeSnsDetail(recipe, recipe.social),
    servings: recipe.servings,
    source: recipe.source === "team" ? APP_NAME : recipe.source?.trim() || null,
    steps: Array.isArray(recipe.steps) ? recipe.steps.filter((step): step is string => typeof step === "string").map(cleanStep) : [],
    have: [...have.filter((item) => !groupedIds.has(item.id)), ...groupHave],
    missing: [...missing.filter((item) => !groupedIds.has(item.id)), ...groupMissing],
    unknown: [...unknown.filter((item) => !groupedIds.has(item.id)), ...groupUnknown],
    cookingIngredients: Array.from(cooking.values(), (item) =>
      toCookingIngredient(item.ingredient, item.rows, item.stock, conversions)),
    hasSeasoning,
  };
}
