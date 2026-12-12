import "server-only";

import { getTodayKST } from "@/lib/expiry";
import { convertToBase, type BaseUnit, type UnitConversion } from "@/lib/units";
import { createClient } from "@/lib/supabase/server";

export type DetailIngredient = {
  id: number;
  name: string;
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
};

export class RecipeDetailUnauthorizedError extends Error {}

function amount(quantity: number | null, unit: string | null) {
  return quantity == null ? null : `${quantity}${unit ?? ""}`;
}

export async function getRecipeDetail(id: number): Promise<RecipeDetail | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new RecipeDetailUnauthorizedError("로그인 필요");

  const [recipeResult, rowsResult, inventoryResult, prefsResult, ingredientsResult, conversionsResult] = await Promise.all([
    supabase.from("recipes").select("title, image_url, servings, steps").eq("id", id).maybeSingle(),
    supabase.from("recipe_ingredients").select("id, ingredient_id, raw_text, quantity, unit, is_optional").eq("recipe_id", id).order("id"),
    supabase.from("inventory").select("ingredient_id, quantity, unit, expires_at").eq("user_id", user.id).eq("status", "active"),
    supabase.from("user_ingredient_prefs").select("ingredient_id, kind").eq("user_id", user.id),
    supabase.from("ingredients").select("id, name, category, is_basic_seasoning"),
    supabase.from("ingredient_unit_conversions").select("ingredient_id, unit, amount, base_unit"),
  ]);
  const error = recipeResult.error ?? rowsResult.error ?? inventoryResult.error ?? prefsResult.error ?? ingredientsResult.error ?? conversionsResult.error;
  if (error) throw new Error("레시피 상세 조회 실패", { cause: error });
  const recipe = recipeResult.data;
  if (!recipe) return null;

  const names = new Map((ingredientsResult.data ?? []).map((item) => [item.id, item]));
  const staples = new Set((prefsResult.data ?? []).filter((item) => item.kind === "staple").map((item) => item.ingredient_id));
  const conversions = (conversionsResult.data ?? []) as UnitConversion[];
  const today = getTodayKST();
  const inventory = (inventoryResult.data ?? []).filter((item) => !item.expires_at || item.expires_at >= today);
  const have: DetailIngredient[] = [];
  const missing: DetailIngredient[] = [];
  const unknown: DetailIngredient[] = [];

  for (const row of rowsResult.data ?? []) {
    const ingredient = row.ingredient_id == null ? null : names.get(row.ingredient_id);
    const base = { id: row.id, name: ingredient?.name ?? row.raw_text, optional: row.is_optional, needed: amount(row.quantity, row.unit), held: null };
    if (!ingredient || row.ingredient_id == null) {
      unknown.push({ ...base, state: "unknown" });
      continue;
    }
    if (ingredient.name === "물") {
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
    const heldLabel = `${total}${required.unit as BaseUnit}`;
    const detail = { ...base, held: heldLabel };
    if (total >= required.quantity) have.push({ ...detail, state: "enough" });
    else missing.push({ ...detail, state: "short" });
  }

  return {
    title: recipe.title,
    imageUrl: recipe.image_url,
    servings: recipe.servings,
    steps: Array.isArray(recipe.steps) ? recipe.steps.filter((step): step is string => typeof step === "string") : [],
    have, missing, unknown,
  };
}
