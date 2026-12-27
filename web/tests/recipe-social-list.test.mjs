import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { createLoader } from "./load-module.mjs";

// 추천에는 SNS 레시피가 섞이지 않는지, SNS로 걸러도 순서, 점수, 부족한 재료가 그대로인지 본다 (#292, #293, #364)

const TOTAL = 1203;
const recipeIds = Array.from({ length: TOTAL }, (_, index) => index + 1);
const social = (overrides) => ({ channel_name: "채널", is_trending: false, is_recommendable: true, ...overrides });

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

const withoutSns = (recipes) => recipes.map((recipe) => Object.fromEntries(Object.entries(recipe).filter(([key]) => key !== "sns" && key !== "owned_ingredients")));
const isSns = ({ recipe_id }) => recipe_id in SOCIAL;
const isStopped = ({ recipe_id }) => SOCIAL[recipe_id]?.is_recommendable === false;
const snsOf = (recipes) => Object.fromEntries(recipes.flatMap(({ recipe_id, sns }) => sns ? [[recipe_id, sns]] : []));
const NORMAL = { platform: "YouTube", channel_name: "채널", is_trending: false };
const TRENDING = { platform: "YouTube", channel_name: "채널", is_trending: true };

test("추천에는 SNS 레시피가 빠지고 SNS 목록에는 SNS 레시피만 남는다. 순서, 점수, 부족한 재료는 그대로다", async () => {
  const before = load({});
  const after = load(SOCIAL);
  assert.ok((await before.getRecipeRecommendations()).recipes.some(isStopped));

  for (const args of [{}, { ingredientIds: [3], includeNeedsMore: true }]) {
    const old = await before.getRecipeRecommendations(args);
    const now = await after.getRecipeRecommendations(args);
    const sns = await after.getRecipeRecommendations({ ...args, source: "sns" });
    for (const group of ["recipes", "needs_more_recipes"]) {
      const all = old[group] ?? [];
      assert.deepEqual(withoutSns(now[group] ?? []), withoutSns(all.filter((recipe) => !isSns(recipe))));
      assert.deepEqual(withoutSns(sns[group] ?? []), withoutSns(all.filter((recipe) => isSns(recipe) && !isStopped(recipe))));
    }
    assert.ok(now.recipes.length > 0 && sns.recipes.length > 0);
    assert.deepEqual(now.filtered_ingredients, sns.filtered_ingredients);
  }
});

test("1,000번째 이후 레시피까지 출처와 인기 여부를 붙이고 레시피마다 DB를 부르지 않는다", async () => {
  const { calls, getRecipeRecommendations, searchRecipes } = load(SOCIAL);
  const { recipes } = await getRecipeRecommendations({ source: "sns" });
  assert.deepEqual(snsOf(recipes), { 5: NORMAL, 6: TRENDING, 1194: NORMAL, 1201: TRENDING });
  // 레시피 1,202개를 두 쪽으로 나눠 읽은 것이 전부다
  assert.equal(calls.filter((table) => table === "recipes").length, 2);
  assert.ok(!calls.includes("recipe_social_metadata"));

  // 이름으로 찾은 레시피는 SNS 레시피도 빼지 않는다
  const found = await searchRecipes("요리");
  assert.deepEqual(snsOf(found), { 5: NORMAL, 6: TRENDING, 1194: NORMAL, 1201: TRENDING });
  assert.equal(found.find(({ recipe_id }) => recipe_id === 1).sns, null);
});

test("추천을 멈춘 레시피는 두 묶음과 검색에서 모두 빠진다", async () => {
  // 둘 다 두부가 들었다. 6은 재료 셋 중 둘이 있어 추천 묶음, 15는 하나만 있어 아래 묶음이다
  const stop = { 6: social({ is_recommendable: false }), 15: social({ is_recommendable: false }) };
  const options = { ingredientIds: [3], includeNeedsMore: true, source: "sns" };
  const on = await load({ 6: social(), 15: social() }).getRecipeRecommendations(options);
  assert.ok(on.recipes.some(({ recipe_id }) => recipe_id === 6));
  assert.ok(on.needs_more_recipes.some(({ recipe_id }) => recipe_id === 15));

  const stopped = load(stop);
  const off = await stopped.getRecipeRecommendations(options);
  assert.ok([...off.recipes, ...off.needs_more_recipes].every(({ recipe_id }) => !(recipe_id in stop)));
  assert.equal(off.recipes.length, on.recipes.length - 1);
  assert.equal(off.needs_more_recipes.length, on.needs_more_recipes.length - 1);
  // 추천을 멈췄다고 SNS가 아닌 레시피처럼 추천에 나오지도 않는다
  const recommended = await stopped.getRecipeRecommendations({ ...options, source: undefined });
  assert.ok([...recommended.recipes, ...recommended.needs_more_recipes].every(({ recipe_id }) => !(recipe_id in stop)));
  const found = async ({ searchRecipes }) => (await searchRecipes("요리")).map(({ recipe_id }) => recipe_id);
  assert.deepEqual((await found(stopped)).toSorted((a, b) => a - b), (await found(load({}))).filter((id) => !(id in stop)).toSorted((a, b) => a - b));
});

const idsOf = (recipes) => recipes.map(({ recipe_id }) => recipe_id);

test("SNS 필터와 재료를 같이 쓰면 그 재료가 든 SNS 레시피만 남는다", async () => {
  const { getRecipeRecommendations } = load(SOCIAL);
  // 1201은 두부(3)가 없다
  assert.deepEqual(idsOf((await getRecipeRecommendations({ ingredientIds: [3], source: "sns" })).recipes), [6, 1194]);
});

test("SNS만 볼 때는 고른 재료가 없어도 조건을 통과하지 못한 SNS 레시피를 부족한 재료가 적은 순서로 준다", async () => {
  // 15와 30은 두부와 양파가 없다. 30은 대파도 있어 점수가 높다. 66은 제외 재료(새우)가 들었고, 45는 추천을 멈췄다
  const { getRecipeRecommendations } = load({
    5: social(), 15: social(), 30: social(), 66: social(), 45: social({ is_recommendable: false }),
  });
  const { recipes, needs_more_recipes, filtered_ingredients } = await getRecipeRecommendations({ source: "sns", includeNeedsMore: true });
  assert.deepEqual(idsOf(recipes), idsOf((await getRecipeRecommendations({ source: "sns" })).recipes));
  assert.deepEqual(idsOf(recipes), [5]);
  assert.deepEqual(idsOf(needs_more_recipes), [30, 15]);
  assert.ok(needs_more_recipes.every(({ tier, sns }) => tier === null && sns));
  assert.equal(filtered_ingredients, undefined);
  // SNS로 거르지 않으면 레시피 전체가 되므로 전처럼 주지 않는다
  assert.equal((await getRecipeRecommendations({ includeNeedsMore: true })).needs_more_recipes, undefined);
});

test("냉장고가 비어도 SNS 주소에서는 아래 목록과 필터 해제를 보여 준다", async () => {
  const empty = () => null;
  const loadPage = createLoader({
    "./uuid": createLoader()("lib/uuid"),
    "next/server": { connection: async () => {} },
    "next/link": { default: ({ href, children }) => createElement("a", { href }, children) },
    "@/components/retry-button": {},
    "@/components/ui/button": { buttonVariants: () => "" },
    "@/lib/recipe-recommendation-data": {
      getRecipeRecommendations: async () => ({
        has_inventory: false, recipes: [], needs_more_recipes: [{ recipe_id: 1, title: "두부칩" }],
      }),
    },
    "./notification-click-log": {},
    "./recipe-card": { RecipeCardSkeleton: empty },
    "./recipe-group": { RecipeGroup: ({ recipes }) => recipes[0].title },
    "./recipe-search": { RecipeSearch: empty, RecipeSearchFallback: empty },
    "./source-filter": { SourceFilter: empty },
  });
  const Page = loadPage("app/(tabs)/recipes/page.tsx").default;
  const stream = await renderToReadableStream(createElement(Page, { searchParams: Promise.resolve({ source: "sns" }) }));
  const html = await new Response(stream).text();
  assert.match(html, /href="\/recipes"[^>]*>SNS 레시피 해제/);
  assert.match(html, /두부칩/);
  assert.doesNotMatch(html, /등록된 재료 없음/);
});

test("SNS 레시피에만 가진 재료의 이름을 붙인다", async () => {
  const { getRecipeRecommendations } = load(SOCIAL);
  const { recipes } = await getRecipeRecommendations({ source: "sns" });
  const owned = (id) => recipes.find(({ recipe_id }) => recipe_id === id).owned_ingredients;
  // 5는 달걀과 양파 중 달걀만, 6은 달걀·대파·두부 중 달걀과 대파만 있다
  assert.deepEqual(owned(5), [{ ingredient_id: 1, name: "달걀" }]);
  assert.deepEqual(owned(6), [{ ingredient_id: 1, name: "달걀" }, { ingredient_id: 2, name: "대파" }]);
  assert.ok((await getRecipeRecommendations()).recipes.every((recipe) => !("owned_ingredients" in recipe)));
});

test("인기 레시피도 추천에는 섞이지 않고, 인기를 끄면 SNS 목록에 표시 없이 남는다", async () => {
  const trending = load({ 5: social(), 6: social({ is_trending: true }) });
  assert.ok((await trending.getRecipeRecommendations()).recipes.every(({ sns }) => sns === null));
  assert.deepEqual(snsOf((await trending.getRecipeRecommendations({ source: "sns" })).recipes), { 5: NORMAL, 6: TRENDING });

  const ended = load({ 5: social(), 6: social() });
  assert.ok(!idsOf((await ended.getRecipeRecommendations()).recipes).includes(6));
  assert.deepEqual(snsOf((await ended.getRecipeRecommendations({ source: "sns" })).recipes), { 5: NORMAL, 6: NORMAL });
});

test("선택 재료로만 든 레시피는 SNS 필터와 같이 걸러도 나오지 않는다", async () => {
  const { getRecipeRecommendations } = load({ 6: social({ is_trending: true }) }, { optional: [[6, 3]] });
  assert.deepEqual((await getRecipeRecommendations({ ingredientIds: [3], source: "sns" })).recipes, []);
  assert.deepEqual(idsOf((await getRecipeRecommendations({ source: "sns" })).recipes), [6]);
});

test("추천 API도 주소의 SNS 조건을 화면과 같게 쓰고 모르는 값은 무시한다", async () => {
  const { getRecipeRecommendations, loadModule } = load(SOCIAL);
  const { GET } = loadModule("app/api/recipes/recommend/route");
  const recipes = async (search) => (await (await GET(new Request(`http://a.invalid/api/recipes/recommend${search}`))).json()).recipes;
  const all = await recipes("");
  assert.ok(all.length > 0 && all.every(({ sns }) => sns === null));
  assert.deepEqual(await recipes("?source=sns"), (await getRecipeRecommendations({ source: "sns" })).recipes);
  assert.deepEqual(idsOf(await recipes("?ingredients=3&source=sns")), [6, 1194]);
  assert.deepEqual(await recipes("?source=youtube"), all);
});
