import "server-only";

import { getExpiryStatus, getTodayKST } from "@/lib/expiry";
import { convertToBase, type UnitConversion } from "@/lib/units";
import { createClient } from "@/lib/supabase/server";

export type DetailIngredient = {
  id: number;
  name: string;
  rawText: string;
  optional: boolean;
  needed: string | null;
  held: string | null;
  state: "enough" | "short" | "present" | "staple" | "water" | "missing" | "unknown";
};

export type RecipeDetail = {
  title: string;
  imageUrl: string | null;
  servings: number | null;
  steps: string[];
  have: DetailIngredient[];
  missing: DetailIngredient[];
  unknown: DetailIngredient[];
  cookingIngredients: CookingIngredient[];
};

export type CookingIngredient = {
  ingredientId: number;
  name: string;
  mode: "quantity" | "all";
  quantity: number | null;
  unit: string | null;
};

export class RecipeDetailUnauthorizedError extends Error {}

// 환산하면 0.30000000000000004처럼 나올 수 있어 소수 첫째 자리까지만 보여 준다.
function formatQuantity(quantity: number) {
  return String(Math.round(quantity * 10) / 10);
}

function amount(quantity: number | null, unit: string | null) {
  return quantity == null ? null : `${formatQuantity(quantity)}${unit ?? ""}`;
}

export async function getRecipeDetail(id: number): Promise<RecipeDetail | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new RecipeDetailUnauthorizedError("로그인 필요");

  // 재료 사전과 환산표는 이 레시피에 쓰인 재료만 함께 읽는다. 표 전체를 읽으면 1000행에서 잘린다.
  const [recipeResult, rowsResult, linksResult, inventoryResult, prefsResult] = await Promise.all([
    supabase.from("recipes").select("title, image_url, servings, steps").eq("id", id).maybeSingle(),
    supabase.from("recipe_ingredients")
      .select("id, ingredient_id, raw_text, quantity, unit, is_optional, ingredient:ingredients(id, name, category, is_basic_seasoning, is_always_available, ingredient_unit_conversions(ingredient_id, unit, amount, base_unit))")
      .eq("recipe_id", id).order("id"),
    // 사전에 없는 재료 가운데 내가 추가한 재료와 이름이 같은 것 (#303)
    supabase.from("my_recipe_ingredient_links").select("recipe_ingredient_id, ingredient_id, name, category").eq("recipe_id", id),
    supabase.from("inventory").select("ingredient_id, quantity, unit, expires_at").eq("user_id", user.id).eq("status", "active"),
    supabase.from("user_ingredient_prefs").select("ingredient_id, kind").eq("user_id", user.id),
  ]);
  const error = recipeResult.error ?? rowsResult.error ?? linksResult.error ?? inventoryResult.error ?? prefsResult.error;
  if (error) throw new Error("레시피 상세 조회 실패", { cause: error });
  const recipe = recipeResult.data;
  if (!recipe) return null;

  const links = new Map((linksResult.data ?? []).map((link) => [link.recipe_ingredient_id, link]));
  const rows = (rowsResult.data ?? []).map((row) => {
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
  const conversions = rows.flatMap((row) => row.ingredient?.ingredient_unit_conversions ?? []) as UnitConversion[];
  const today = getTodayKST();
  // 추천 계산과 같은 기준으로, 소비기한이 지난 재료는 가진 것으로 세지 않는다.
  const inventory = (inventoryResult.data ?? []).filter((item) => getExpiryStatus(item.expires_at, today) !== "expired");
  const have: DetailIngredient[] = [];
  const missing: DetailIngredient[] = [];
  const unknown: DetailIngredient[] = [];
  const cooking = new Map<number, CookingIngredient & { convertible: boolean }>();

  for (const row of rows) {
    const ingredient = row.ingredient;
    const base = { id: row.id, name: ingredient?.name ?? row.raw_text, rawText: row.raw_text, optional: row.is_optional, needed: amount(row.quantity, row.unit), held: null };
    if (!ingredient) {
      unknown.push({ ...base, state: "unknown" });
      continue;
    }
    if (ingredient.is_always_available) {
      have.push({ ...base, state: "water" });
      continue;
    }
    if (ingredient.is_basic_seasoning && staples.has(ingredient.id)) {
      have.push({ ...base, state: "staple" });
      continue;
    }
    const stock = inventory.filter((item) => item.ingredient_id === ingredient.id);
    if (stock.length === 0) {
      missing.push({ ...base, state: "missing" });
      continue;
    }
    if (!row.is_optional && ingredient.category !== "sauce") {
      const stockUnit = stock[0].unit;
      const stockBase = convertToBase({ ingredientId: ingredient.id, quantity: 1, unit: stockUnit }, conversions);
      const recipeBase = convertToBase({ ingredientId: ingredient.id, quantity: row.quantity, unit: row.unit }, conversions);
      const heldBases = stock.map((item) => convertToBase({ ingredientId: ingredient.id, quantity: item.quantity, unit: item.unit }, conversions));
      const canConvert = stockBase.status === "converted" && recipeBase.status === "converted"
        && stockBase.unit === recipeBase.unit && stockBase.quantity > 0
        && heldBases.every((item) => item.status === "converted" && item.unit === recipeBase.unit);
      const sameStockUnit = stock.every((item) => item.unit === stockUnit);
      const displayUnit = canConvert ? (sameStockUnit ? stockUnit : recipeBase.unit) : null;
      const displayQuantity = canConvert ? (sameStockUnit ? recipeBase.quantity / stockBase.quantity : recipeBase.quantity) : null;
      const previous = cooking.get(ingredient.id);
      if (!previous) {
        cooking.set(ingredient.id, {
          ingredientId: ingredient.id, name: ingredient.name,
          mode: canConvert ? "quantity" : "all",
          quantity: displayQuantity,
          unit: displayUnit,
          convertible: canConvert,
        });
      } else if (!canConvert || !previous.convertible) {
        cooking.set(ingredient.id, { ...previous, mode: "all", quantity: null, unit: null, convertible: false });
      } else {
        cooking.set(ingredient.id, { ...previous, quantity: (previous.quantity ?? 0) + (displayQuantity ?? 0) });
      }
    }
    // 양념·소스는 보유 여부만 판단한다. 주재료의 환산 불가 행도 보유 여부만 보여 준다.
    if (ingredient.category === "sauce" || row.quantity == null) {
      have.push({ ...base, state: "present" });
      continue;
    }
    const required = convertToBase({ ingredientId: ingredient.id, quantity: row.quantity, unit: row.unit }, conversions);
    const held = stock.map((item) => convertToBase({ ingredientId: ingredient.id, quantity: item.quantity, unit: item.unit }, conversions));
    if (required.status !== "converted" || held.some((item) => item.status !== "converted" || item.unit !== required.unit)) {
      have.push({ ...base, state: "present" });
      continue;
    }
    const total = held.reduce((sum, item) => sum + (item.status === "converted" ? item.quantity : 0), 0);
    // 필요한 양과 가진 양을 같은 기준 단위로 보여 준다. 레시피 원래 단위가 다르면 괄호로 덧붙인다.
    const neededBase = amount(required.quantity, required.unit);
    const detail = {
      ...base,
      needed: row.unit === required.unit ? neededBase : `${neededBase}(${base.needed})`,
      held: amount(total, required.unit),
    };
    if (total >= required.quantity) have.push({ ...detail, state: "enough" });
    else missing.push({ ...detail, state: "short" });
  }

  return {
    title: recipe.title,
    imageUrl: recipe.image_url,
    servings: recipe.servings,
    steps: Array.isArray(recipe.steps) ? recipe.steps.filter((step): step is string => typeof step === "string") : [],
    have, missing, unknown,
    cookingIngredients: Array.from(cooking.values()).map((item) => ({
      ingredientId: item.ingredientId, name: item.name, mode: item.mode,
      quantity: item.quantity, unit: item.unit,
    })),
  };
}
