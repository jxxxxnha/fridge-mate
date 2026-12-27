import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 승인한 SNS 레시피와 실제 사전·환산표로 추천과 요리 완료 제안량을 본다 (#294).
// 재고를 실제로 빼는 DB 함수는 supabase/tests/cooking_check.sql에서 본다.

const seed = new URL("../../supabase/seed-data/", import.meta.url);
const readCsv = (name) => fs.readFileSync(new URL(name, seed), "utf8").trim().split(/\r?\n/).slice(1).map((line) => line.split(","));
const readJson = (name) => JSON.parse(fs.readFileSync(new URL(`sns/approved/${name}`, seed), "utf8"));

const conversions = readCsv("unit_conversions.csv")
  .map(([ingredient_name, unit, amount, base_unit]) => ({ ingredient_name, unit, amount: Number(amount), base_unit }));
// 가운데 출처 칸에는 쉼표가 있을 수 있어 앞 두 칸과 뒤 두 칸만 쓴다
const ingredients = readCsv("ingredients.csv").map((cells, index) => ({
  id: index + 1, name: cells[0], category: cells[1],
  is_basic_seasoning: cells.at(-2) === "true", is_always_available: cells.at(-1) === "true",
}));
const byName = (name) => {
  const found = ingredients.find((item) => item.name === name);
  assert.ok(found, `사전에 없는 재료: ${name}`);
  return found;
};

const [tofuChip] = readJson("sns-recipes.json");
const tofuChipItems = readJson("sns-recipe-ingredients.json")
  .find(({ source_id }) => source_id === tofuChip.source_id).ingredients
  .map((item) => [item.ingredient_name, item.quantity, item.unit, item.is_optional]);

// 두부칩만 승인본이다. 나머지는 이 시험에만 있고 서비스 데이터에는 넣지 않는다
const TOFU_CHIP = 1, EGG_ROLL = 2, TORTILLA = 3;
const RECIPES = {
  [TOFU_CHIP]: { ...tofuChip, items: tofuChipItems },
  [EGG_ROLL]: {
    title: "시험용 달걀말이", source: "YouTube", source_id: "T294eggroll",
    items: [["달걀", 4, "개"], ["당근", 10, "g"], ["대파", 10, "g"], ["소금", null, null], ["김", 1, "g", true]],
  },
  [TORTILLA]: { title: "시험용 또띠아", source: "시험용", source_id: "1", items: [["또띠아", 60, "g"]] },
};

// 양념(소금)과 선택 재료(김)도 갖고 있어야 요리 완료에서 빼지 않는지 볼 수 있다
const STOCK = [
  ["두부", 1, "모"], ["달걀", 6, "개"], ["당근", 30, "g"], ["대파", 30, "g"], ["또띠아", 5, "개"], ["소금", 100, "g"], ["김", 10, "g"],
];

/** 두 계정(a, b)의 냉장고는 같다. excluded는 계정별 제외 재료 이름이다 */
function open(userId, excluded = {}) {
  const tables = {
    ingredients,
    inventory: ["a", "b"].flatMap((user_id) => STOCK.map(([name, quantity, unit]) => ({
      user_id, status: "active", ingredient_id: byName(name).id, quantity, unit, expires_at: null,
    }))),
    user_excluded_groups: [],
    user_ingredient_prefs: Object.entries(excluded).flatMap(([user_id, names]) =>
      names.map((name) => ({ user_id, ingredient_id: byName(name).id, kind: "excluded" }))),
    recipes: Object.entries(RECIPES).map(([id, { title, source, source_id }]) => ({
      id: Number(id), title, source, source_id, image_url: null, servings: null, steps: ["굽는다"], is_recommendable: true,
      social: source === "YouTube"
        ? { video_url: `https://www.youtube.com/watch?v=${source_id}`, channel_name: "채널", is_video_active: true, is_trending: false, is_recommendable: true }
        : null,
    })),
    my_recipe_ingredient_links: [],
    recipe_ingredients: Object.entries(RECIPES).flatMap(([recipe_id, { items }]) =>
      items.map(([name, quantity, unit, is_optional = false], index) => {
        const ingredient = byName(name);
        return {
          id: Number(recipe_id) * 100 + index, recipe_id: Number(recipe_id), ingredient_id: ingredient.id, raw_text: name, quantity, unit, is_optional,
          ingredient: {
            ...ingredient,
            ingredient_unit_conversions: conversions.filter(({ ingredient_name }) => ingredient_name === name)
              .map(({ unit, amount, base_unit }) => ({ ingredient_id: ingredient.id, unit, amount, base_unit })),
          },
        };
      })),
  };
  const from = (table) => {
    let rows = tables[table];
    const query = {
      select: () => query,
      eq: (column, value) => { rows = rows.filter((row) => row[column] === value); return query; },
      order: () => query,
      range: () => query,
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (resolve, reject) => Promise.resolve({ data: rows, error: null, count: rows.length }).then(resolve, reject),
    };
    return query;
  };
  const client = { auth: { getUser: async () => ({ data: { user: { id: userId } }, error: null }) }, from };
  const load = createLoader({ "@/lib/supabase/server": { createClient: async () => client } });
  const recommended = async (source) => (await load("lib/recipe-recommendation-data").getRecipeRecommendations({ source }))
    .recipes.map(({ recipe_id }) => recipe_id).toSorted((x, y) => x - y);
  return {
    /** 추천 목록과 SNS 목록에 나오는 레시피 */
    recommended: async () => ({ normal: await recommended(), sns: await recommended("sns") }),
    /** 요리 완료 확인 화면에 뜨는 재료별 제안 */
    suggested: async (recipeId) => {
      const { cookingIngredients } = await load("lib/recipe-detail-data").getRecipeDetail(recipeId);
      const { formatCookingAmount } = load("lib/cooking-amount");
      return Object.fromEntries(cookingIngredients.map(({ name, mode, quantity, unit }) =>
        [name, mode === "all" ? "다 씀" : `${formatCookingAmount(quantity)}${unit}`]));
    },
  };
}

test("두부 1모가 있으면 두부칩 150g을 0.5모로 제안하고 소금은 빼지 않는다", async () => {
  assert.deepEqual(await open("a").suggested(TOFU_CHIP), { 두부: "0.5모" });
});

test("개와 g이 섞인 레시피는 재고 단위 그대로 제안하고 선택 재료는 빼지 않는다", async () => {
  assert.deepEqual(await open("a").suggested(EGG_ROLL), { 달걀: "4개", 당근: "10g", 대파: "10g" });
});

test("환산값이 없는 재료는 양을 제안하지 않고 다 썼는지만 묻는다", async () => {
  // 또띠아에 환산값이 생기면 이 시험은 뜻이 없어진다. 그때는 환산값이 없는 다른 재료로 바꾼다
  assert.ok(!conversions.some(({ ingredient_name }) => ingredient_name === "또띠아"));
  assert.deepEqual(await open("a").suggested(TORTILLA), { 또띠아: "다 씀" });
});

test("필수든 선택이든 제외한 계정에서만 SNS 레시피가 빠진다", async () => {
  const all = { normal: [TORTILLA], sns: [TOFU_CHIP, EGG_ROLL] };
  assert.deepEqual(await open("a").recommended(), all);

  const optional = { b: ["김"] };
  assert.deepEqual(await open("b", optional).recommended(), { ...all, sns: [TOFU_CHIP] });
  assert.deepEqual(await open("a", optional).recommended(), all);

  const required = { b: ["두부"] };
  assert.deepEqual(await open("b", required).recommended(), { ...all, sns: [EGG_ROLL] });
  assert.deepEqual(await open("a", required).recommended(), all);
});
