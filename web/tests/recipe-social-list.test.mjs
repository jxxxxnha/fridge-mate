import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 추천 목록과 검색에 SNS 정보를 붙인 뒤에도 순서, 점수, 부족한 재료가 그대로인지 본다 (#292)

const TOTAL = 1203;
const recipeIds = Array.from({ length: TOTAL }, (_, index) => index + 1);
const social = (overrides) => ({ is_trending: false, is_recommendable: true, ...overrides });

// 1,000번째 앞뒤에 네 경우를 둔다. 1202는 SNS 쪽에서, 1203은 recipes 쪽에서 추천을 멈춘 레시피다
const SOCIAL = {
  5: social(), 6: social({ is_trending: true }), 7: social({ is_recommendable: false }),
  1200: social(), 1201: social({ is_trending: true }), 1202: social({ is_recommendable: false }), 1203: social(),
};

function tablesWith(socialById) {
  return {
    inventory: [
      { user_id: "a", status: "active", ingredient_id: 1, quantity: 1, unit: "개", expires_at: null },
      { user_id: "a", status: "active", ingredient_id: 2, quantity: 1, unit: "개", expires_at: null },
    ],
    user_ingredient_prefs: [{ user_id: "a", ingredient_id: 6, kind: "excluded" }],
    ingredients: ["달걀", "대파", "두부", "양파", "소금", "새우", "물"].map((name, index) => ({
      id: index + 1, name, is_basic_seasoning: name === "소금" || name === "물", is_always_available: name === "물",
    })),
    ingredient_aliases: [],
    recipes: recipeIds.map((id) => ({
      id, title: `요리${id}`, image_url: null, is_recommendable: id !== 1203,
      source: socialById[id] ? "YouTube" : "식품안전나라", social: socialById[id] ?? null,
    })),
    // 레시피마다 재료 구성을 다르게 해서 점수와 부족한 재료가 갈리게 한다
    recipe_ingredients: recipeIds.flatMap((recipe_id) => [
      [1, true], [2, recipe_id % 2 === 0], [3, recipe_id % 3 === 0], [4, recipe_id % 5 === 0], [5, recipe_id % 7 === 0], [6, recipe_id % 11 === 0],
    ].filter(([, used]) => used).map(([ingredient_id]) => ({
      id: recipe_id * 10 + ingredient_id, recipe_id, ingredient_id, is_optional: false, raw_text: `재료${ingredient_id}`,
    }))),
  };
}

function load(socialById) {
  const tables = tablesWith(socialById);
  const calls = [];
  const from = (table) => {
    calls.push(table);
    let rows = tables[table];
    let range = [0, Infinity];
    const query = {
      // !inner로 붙이면 실제 DB처럼 SNS 정보가 없는 레시피가 빠진다. 잘못 바꾸면 아래 시험이 실패한다
      select: (columns) => { if (columns.includes("!inner")) rows = rows.filter((row) => row.social); return query; },
      eq: (column, value) => { rows = rows.filter((row) => row[column] === value); return query; },
      order: () => query,
      range: (start, end) => { range = [start, end]; return query; },
      then: (resolve, reject) => Promise.resolve({
        // Supabase처럼 한 번에 1000행까지만 준다
        data: rows.slice(range[0], Math.min(range[1] + 1, range[0] + 1000)), error: null, count: rows.length,
      }).then(resolve, reject),
    };
    return query;
  };
  const client = { auth: { getUser: async () => ({ data: { user: { id: "a" } }, error: null }) }, from };
  return { calls, ...createLoader({ "@/lib/supabase/server": { createClient: async () => client } })("lib/recipe-recommendation-data") };
}

const withoutSns = (recipes) => recipes.map((recipe) => Object.fromEntries(Object.entries(recipe).filter(([key]) => key !== "sns")));
const isStopped = ({ recipe_id }) => SOCIAL[recipe_id]?.is_recommendable === false;
const snsOf = (recipes) => Object.fromEntries(recipes.flatMap(({ recipe_id, sns }) => sns ? [[recipe_id, sns]] : []));
const NORMAL = { platform: "YouTube", is_trending: false };
const TRENDING = { platform: "YouTube", is_trending: true };

test("SNS 정보를 붙여도 추천 순서, 점수, 부족한 재료는 그대로이고 추천을 멈춘 레시피만 빠진다", async () => {
  const before = load({});
  const after = load(SOCIAL);
  assert.ok((await before.getRecipeRecommendations()).recipes.some(isStopped));

  for (const args of [{}, { ingredientIds: [3], includeNeedsMore: true }]) {
    const old = await before.getRecipeRecommendations(args);
    const now = await after.getRecipeRecommendations(args);
    assert.deepEqual(withoutSns(now.recipes), withoutSns(old.recipes.filter((recipe) => !isStopped(recipe))));
    assert.deepEqual(
      withoutSns(now.needs_more_recipes ?? []),
      withoutSns((old.needs_more_recipes ?? []).filter((recipe) => !isStopped(recipe))),
    );
  }
});

test("1,000번째 이후 레시피까지 출처와 인기 여부를 붙이고 레시피마다 DB를 부르지 않는다", async () => {
  const { calls, getRecipeRecommendations, searchRecipes } = load(SOCIAL);
  const { recipes } = await getRecipeRecommendations();
  assert.deepEqual(snsOf(recipes), { 5: NORMAL, 6: TRENDING, 1200: NORMAL, 1201: TRENDING });
  assert.equal(recipes.find(({ recipe_id }) => recipe_id === 1).sns, null);
  // 레시피 1,202개를 두 쪽으로 나눠 읽은 것이 전부다
  assert.equal(calls.filter((table) => table === "recipes").length, 2);
  assert.ok(!calls.includes("recipe_social_metadata"));

  assert.deepEqual(snsOf(await searchRecipes("요리")), { 5: NORMAL, 6: TRENDING, 1200: NORMAL, 1201: TRENDING });
});

test("추천을 멈춘 레시피는 두 묶음과 검색에서 모두 빠진다", async () => {
  // 둘 다 두부가 들었다. 6은 재료 셋 중 둘이 있어 추천 묶음, 15는 하나만 있어 아래 묶음이다
  const stop = { 6: social({ is_recommendable: false }), 15: social({ is_recommendable: false }) };
  const options = { ingredientIds: [3], includeNeedsMore: true };
  const on = await load({}).getRecipeRecommendations(options);
  assert.ok(on.recipes.some(({ recipe_id }) => recipe_id === 6));
  assert.ok(on.needs_more_recipes.some(({ recipe_id }) => recipe_id === 15));

  const stopped = load(stop);
  const off = await stopped.getRecipeRecommendations(options);
  assert.ok([...off.recipes, ...off.needs_more_recipes].every(({ recipe_id }) => !(recipe_id in stop)));
  assert.equal(off.recipes.length, on.recipes.length - 1);
  assert.equal(off.needs_more_recipes.length, on.needs_more_recipes.length - 1);
  const found = async ({ searchRecipes }) => (await searchRecipes("요리")).map(({ recipe_id }) => recipe_id);
  assert.deepEqual((await found(stopped)).toSorted((a, b) => a - b), (await found(load({}))).filter((id) => !(id in stop)).toSorted((a, b) => a - b));
});
