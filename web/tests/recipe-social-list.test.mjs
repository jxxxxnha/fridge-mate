import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

const { pickTrending } = createLoader()("lib/recipe-social");

// 추천 목록과 검색에 SNS 정보를 붙인 뒤에도 순서, 점수, 부족한 재료가 그대로인지 본다 (#292)

const TOTAL = 1203;
const recipeIds = Array.from({ length: TOTAL }, (_, index) => index + 1);
const social = (overrides) => ({ is_trending: false, is_recommendable: true, ...overrides });

// 1,000번째 앞뒤에 네 경우를 둔다. 1202는 SNS 쪽에서, 1203은 recipes 쪽에서 추천을 멈춘 레시피다
const SOCIAL = {
  5: social(), 6: social({ is_trending: true }), 7: social({ is_recommendable: false }),
  1194: social(), 1201: social({ is_trending: true }), 1202: social({ is_recommendable: false }), 1203: social(),
};

function tablesWith(socialById) {
  return {
    inventory: [
      { user_id: "a", status: "active", ingredient_id: 1, quantity: 1, unit: "개", expires_at: null },
      { user_id: "a", status: "active", ingredient_id: 2, quantity: 1, unit: "개", expires_at: null },
    ],
    user_excluded_groups: [],
    user_ingredient_prefs: [{ user_id: "a", ingredient_id: 6, kind: "excluded" }],
    ingredients: ["달걀", "대파", "두부", "양파", "소금", "새우", "물"].map((name, index) => ({
      id: index + 1, name, is_basic_seasoning: name === "소금" || name === "물", is_always_available: name === "물",
    })),
    ingredient_aliases: [],
    my_recipe_ingredient_links: [],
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

/** optional: 선택 재료로 바꿀 [레시피 번호, 재료 번호] */
function load(socialById, { optional = [] } = {}) {
  const tables = tablesWith(socialById);
  for (const row of tables.recipe_ingredients) {
    row.is_optional = optional.some(([recipeId, ingredientId]) => row.recipe_id === recipeId && row.ingredient_id === ingredientId);
  }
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
  const loadModule = createLoader({
    "@/lib/supabase/server": { createClient: async () => client }, "next/server": { connection: async () => {} },
  });
  return { calls, loadModule, ...loadModule("lib/recipe-recommendation-data") };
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
  assert.deepEqual(snsOf(recipes), { 5: NORMAL, 6: TRENDING, 1194: NORMAL, 1201: TRENDING });
  assert.equal(recipes.find(({ recipe_id }) => recipe_id === 1).sns, null);
  // 레시피 1,202개를 두 쪽으로 나눠 읽은 것이 전부다
  assert.equal(calls.filter((table) => table === "recipes").length, 2);
  assert.ok(!calls.includes("recipe_social_metadata"));

  assert.deepEqual(snsOf(await searchRecipes("요리")), { 5: NORMAL, 6: TRENDING, 1194: NORMAL, 1201: TRENDING });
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

const idsOf = (recipes) => recipes.map(({ recipe_id }) => recipe_id);

test("SNS 필터는 추천 결과에서 SNS 레시피만 점수와 순서 그대로 남긴다", async () => {
  const { getRecipeRecommendations } = load(SOCIAL);
  for (const args of [{}, { ingredientIds: [3] }, { ingredientIds: [3], includeNeedsMore: true }]) {
    const all = await getRecipeRecommendations(args);
    const filtered = await getRecipeRecommendations({ ...args, source: "sns" });
    assert.deepEqual(filtered.recipes, all.recipes.filter(({ sns }) => sns));
    assert.deepEqual(filtered.needs_more_recipes, all.needs_more_recipes?.filter(({ sns }) => sns));
    assert.deepEqual(filtered.filtered_ingredients, all.filtered_ingredients);
    assert.ok(filtered.recipes.length < all.recipes.length);
  }
  // 두부(3)가 든 SNS 레시피만 남는다. 1201은 두부가 없다
  assert.deepEqual(idsOf((await getRecipeRecommendations({ ingredientIds: [3], source: "sns" })).recipes), [6, 1194]);
});

test("요즘 인기는 추천 조건을 통과한 레시피에서만 고르고, 인기를 끄면 추천과 SNS 목록에는 남는다", async () => {
  const on = social({ is_trending: true });
  // 66은 제외 재료(새우)만 아니면 조건을 통과하고, 15는 재료 셋 중 하나만 있어 추천 조건을 통과하지 못한다
  const trending = await load({ 5: social(), 6: on, 15: on, 66: on }).getRecipeRecommendations({ ingredientIds: [3], includeNeedsMore: true });
  assert.deepEqual(idsOf(pickTrending(trending.recipes)), [6]);
  assert.ok(idsOf(trending.needs_more_recipes).includes(15));

  const { getRecipeRecommendations } = load({ 5: social(), 6: social(), 66: on });
  const ended = await getRecipeRecommendations();
  assert.deepEqual(pickTrending(ended.recipes), []);
  assert.ok(idsOf(ended.recipes).includes(6));
  assert.deepEqual(idsOf((await getRecipeRecommendations({ source: "sns" })).recipes).toSorted((a, b) => a - b), [5, 6]);
});

test("선택 재료로만 든 레시피는 SNS 필터와 같이 걸러도 나오지 않는다", async () => {
  const { getRecipeRecommendations } = load({ 6: social({ is_trending: true }) }, { optional: [[6, 3]] });
  assert.deepEqual((await getRecipeRecommendations({ ingredientIds: [3], source: "sns" })).recipes, []);
  assert.deepEqual(idsOf((await getRecipeRecommendations({ source: "sns" })).recipes), [6]);
});

test("추천 API도 주소의 SNS 조건을 화면과 같게 쓰고 모르는 값은 무시한다", async () => {
  const { GET } = load(SOCIAL).loadModule("app/api/recipes/recommend/route");
  const recipes = async (search) => (await (await GET(new Request(`http://a.invalid/api/recipes/recommend${search}`))).json()).recipes;
  const all = await recipes("");
  assert.deepEqual(await recipes("?source=sns"), all.filter(({ sns }) => sns));
  assert.deepEqual(idsOf(await recipes("?ingredients=3&source=sns")), [6, 1194]);
  assert.deepEqual(await recipes("?source=youtube"), all);
});
