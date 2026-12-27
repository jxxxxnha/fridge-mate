import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src");
// 인증 오류 종류를 가리는 함수는 가짜로 만들지 않고 실제 패키지를 쓴다
const supabaseJs = createRequire(import.meta.url)("@supabase/supabase-js");

function loadModule(relativePath, mocks, cache = new Map()) {
  if (cache.has(relativePath)) return cache.get(relativePath).exports;
  const source = fs.readFileSync(path.join(srcDir, `${relativePath}.ts`), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  cache.set(relativePath, mod);
  new Function("module", "exports", "require", js)(mod, mod.exports, (specifier) => {
    if (specifier === "server-only") return {};
    if (specifier === "@supabase/supabase-js") return supabaseJs;
    if (specifier in mocks) return mocks[specifier];
    if (specifier.startsWith("@/")) return loadModule(specifier.slice(2), mocks, cache);
    throw new Error(`읽지 못하는 경로: ${specifier}`);
  });
  return mod.exports;
}

// Supabase처럼 한 번에 maxRows행까지만 돌려주는 가짜 연결
function fakeTables(rows, maxRows = 1000) {
  return (table) => {
    let selected = table === "recipes"
      ? rows[table].map((row) => ({ is_recommendable: true, ...row }))
      : rows[table];
    let withCount = false;
    let from = 0;
    let to = Infinity;
    const query = {
      select(_columns, options) { withCount = options?.count === "exact"; return query; },
      eq(column, value) { selected = selected.filter((row) => row[column] === value); return query; },
      order(column) { selected = [...selected].sort((a, b) => a[column] - b[column]); return query; },
      range(start, end) { from = start; to = end; return query; },
      then(resolve, reject) {
        const page = selected.slice(from, Math.min(to + 1, from + maxRows));
        const count = withCount ? selected.length : null;
        return Promise.resolve({ data: page, error: null, count }).then(resolve, reject);
      },
    };
    return query;
  };
}

function clientFor(userId, inventories, overrides = {}) {
  const rows = {
    inventory: inventories,
    user_ingredient_prefs: [],
    user_excluded_groups: [],
    ingredients: [
      { id: 1, name: "달걀", is_basic_seasoning: false, is_always_available: false },
      { id: 2, name: "대파", is_basic_seasoning: false, is_always_available: false },
      { id: 3, name: "물", is_basic_seasoning: true, is_always_available: true },
    ],
    ingredient_aliases: [],
    my_recipe_ingredient_links: [],
    recipes: [{ id: 10, title: "달걀 요리", image_url: null }],
    recipe_ingredients: [
      { id: 1, recipe_id: 10, ingredient_id: 1, is_optional: false },
      { id: 2, recipe_id: 10, ingredient_id: 2, is_optional: false },
    ],
    ...overrides,
  };
  return {
    auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null }, error: null }) },
    from: fakeTables(rows),
  };
}

const inventory = (user_id, status = "active") => ({
  user_id, status, ingredient_id: 1, quantity: 1, unit: "개", expires_at: null,
});

test("역할 열을 아직 올리지 않은 DB에서도 기존 레시피를 추천한다", async () => {
  const client = clientFor("a", [inventory("a")]);
  const originalFrom = client.from;
  client.from = (table) => {
    const query = originalFrom(table);
    if (table === "recipe_ingredients") {
      const originalSelect = query.select;
      query.select = (columns, options) => {
        originalSelect(columns, options);
        if (columns.includes("alternative_group")) {
          query.then = (resolve, reject) => Promise.resolve({
            data: null, error: { code: "42703", message: "column recipe_ingredients.alternative_group_minimum does not exist" },
          }).then(resolve, reject);
        }
        return query;
      };
    }
    return query;
  };
  const { getRecipeRecommendations } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": { createClient: async () => client },
  });
  assert.deepEqual((await getRecipeRecommendations()).recipes.map((recipe) => recipe.recipe_id), [10]);
});

test("추천 제외 레시피만 빼고 나머지 순서를 유지한다", async () => {
  const client = clientFor("a", [inventory("a")], {
    recipes: [
      { id: 10, title: "일반 레시피", image_url: null },
      { id: 11, title: "재료 목록 오류", image_url: null, is_recommendable: false },
      { id: 12, title: "다른 일반 레시피", image_url: null },
    ],
    recipe_ingredients: [10, 11, 12].map((recipe_id) => ({
      id: recipe_id, recipe_id, ingredient_id: 1, is_optional: false,
    })),
  });
  const { getRecipeRecommendations } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": { createClient: async () => client },
  });
  const result = await getRecipeRecommendations();
  assert.deepEqual(result.recipes.map((recipe) => recipe.recipe_id), [10, 12]);
});

test("재고의 수량이 없어도 추천 결과는 수량이 있을 때와 같다", async () => {
  const resultWith = async (quantity) => {
    const client = clientFor("a", [{ ...inventory("a"), quantity }]);
    const { getRecipeRecommendations } = loadModule("lib/recipe-recommendation-data", {
      "@/lib/supabase/server": { createClient: async () => client },
    });
    return getRecipeRecommendations();
  };
  const unknown = await resultWith(null);
  assert.deepEqual(unknown.recipes.map((recipe) => recipe.recipe_id), [10]);
  assert.deepEqual(unknown, await resultWith(1));
});

test("미연결 재료 이름을 카드의 부족 재료에 전달한다", async () => {
  const client = clientFor("a", [inventory("a")], {
    recipe_ingredients: [
      { id: 1, recipe_id: 10, ingredient_id: 1, is_optional: false },
      { id: 2, recipe_id: 10, ingredient_id: null, recipe_name: "더덕", is_unmatched_seasoning: false, is_optional: false },
      { id: 3, recipe_id: 10, ingredient_id: null, recipe_name: "맛술", is_unmatched_seasoning: true, is_optional: false },
    ],
  });
  const { getRecipeRecommendations } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": { createClient: async () => client },
  });
  const result = await getRecipeRecommendations();
  assert.deepEqual(result.recipes[0].missing_ingredients, [{ ingredient_id: null, name: "더덕", kind: "core" }]);
});

test("대체 그룹은 부족 목록에 둘 중 하나로 표시한다", async () => {
  const client = clientFor("a", [inventory("a")], {
    ingredients: [
      { id: 1, name: "가지", is_basic_seasoning: false, is_always_available: false },
      { id: 2, name: "새송이버섯", is_basic_seasoning: false, is_always_available: false },
      { id: 3, name: "표고버섯", is_basic_seasoning: false, is_always_available: false },
      { id: 4, name: "물", is_basic_seasoning: true, is_always_available: true },
    ],
    recipe_ingredients: [
      { id: 1, recipe_id: 10, ingredient_id: 1, is_optional: false, alternative_group: null },
      { id: 2, recipe_id: 10, ingredient_id: 2, is_optional: false, alternative_group: "mushroom" },
      { id: 3, recipe_id: 10, ingredient_id: 3, is_optional: false, alternative_group: "mushroom" },
    ],
  });
  const { getRecipeRecommendations } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": { createClient: async () => client },
  });
  const result = await getRecipeRecommendations();
  assert.deepEqual(result.recipes[0].missing_ingredients,
    [{ ingredient_id: null, name: "새송이버섯 또는 표고버섯", kind: "core" }]);
});

test("미연결 재료의 이름이 비면 원문을 카드의 부족 재료에 전달한다", async () => {
  const client = clientFor("a", [inventory("a")], {
    recipe_ingredients: [
      { id: 1, recipe_id: 10, ingredient_id: 1, is_optional: false },
      { id: 2, recipe_id: 10, ingredient_id: null, recipe_name: null, raw_text: "더덕 20g", is_unmatched_seasoning: null, is_optional: false },
    ],
  });
  const { getRecipeRecommendations } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": { createClient: async () => client },
  });
  const result = await getRecipeRecommendations();
  assert.deepEqual(result.recipes[0].missing_ingredients, [{ ingredient_id: null, name: "더덕 20g", kind: "core" }]);
});

test("부족한 재료를 필수, 보조, 양념으로 나눠 그 순서로 준다", async () => {
  const names = ["달걀", "대파", "두부", "참기름"];
  const client = clientFor("a", [inventory("a")], {
    ingredients: [
      ...names.map((name, index) => ({ id: index + 1, name, is_basic_seasoning: name === "참기름", is_always_available: false })),
      { id: 7, name: "물", is_basic_seasoning: true, is_always_available: true },
    ],
    recipe_ingredients: [
      { id: 1, recipe_id: 10, ingredient_id: 4, is_optional: false, ingredient_role: "support" },
      { id: 2, recipe_id: 10, ingredient_id: 2, is_optional: false, ingredient_role: "support" },
      { id: 3, recipe_id: 10, ingredient_id: 1, is_optional: false, ingredient_role: "core" },
      { id: 4, recipe_id: 10, ingredient_id: null, recipe_name: "더덕", is_optional: false, ingredient_role: "support" },
      { id: 5, recipe_id: 10, ingredient_id: 3, is_optional: false, ingredient_role: "core" },
    ],
  });
  const { getRecipeRecommendations } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": { createClient: async () => client },
  });
  const [recipe] = (await getRecipeRecommendations()).recipes;
  assert.equal(recipe.tier, 2);
  assert.deepEqual(recipe.missing_ingredients, [
    { ingredient_id: 3, name: "두부", kind: "core" },
    { ingredient_id: 2, name: "대파", kind: "support" },
    { ingredient_id: null, name: "더덕", kind: "support" },
    { ingredient_id: 4, name: "참기름", kind: "seasoning" },
  ]);
});

test("생강 보유 시 연결된 다진 생강은 부족 재료가 아니다", async () => {
  const client = clientFor("a", [inventory("a")], {
    ingredients: [
      { id: 1, name: "생강", is_basic_seasoning: false, is_always_available: false },
      { id: 3, name: "물", is_basic_seasoning: true, is_always_available: true },
    ],
    recipe_ingredients: [
      { id: 1, recipe_id: 10, ingredient_id: 1, recipe_name: "다진 생강", is_unmatched_seasoning: null, is_optional: false },
    ],
  });
  const { getRecipeRecommendations } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": { createClient: async () => client },
  });
  const result = await getRecipeRecommendations();
  assert.equal(result.recipes[0].coverage, 1);
  assert.deepEqual(result.recipes[0].missing_ingredients, []);
});

test("로그인한 사용자 행만 계산하고 상태 변경을 다음 요청에 반영한다", async () => {
  const inventories = [inventory("a"), inventory("b", "consumed")];
  let userId = "a";
  const client = clientFor(userId, inventories);
  client.auth.getUser = async () => ({ data: { user: { id: userId } }, error: null });
  const { getRecipeRecommendations } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": { createClient: async () => client },
  });

  const first = await getRecipeRecommendations();
  assert.equal(first.recipes.length, 1);
  assert.equal(first.has_inventory, true);
  assert.equal(first.recipes[0].title, "달걀 요리");
  assert.equal(first.recipes[0].image_url, null);
  assert.deepEqual(first.recipes[0].missing_ingredients, [{ ingredient_id: 2, name: "대파", kind: "core" }]);

  userId = "b";
  assert.deepEqual(await getRecipeRecommendations(), { has_inventory: false, recipes: [] });
  userId = "a";
  inventories[0].status = "consumed";
  assert.deepEqual(await getRecipeRecommendations(), { has_inventory: false, recipes: [] });
});

test("지정한 다섯 양념만 추천의 보유 비율에서 뺀다", async () => {
  const seasonings = ["우스터소스", "쌈장", "두반장", "육수", "버섯마늘소금"];
  const ingredients = [
    { id: 1, name: "달걀", is_basic_seasoning: false, is_always_available: false },
    { id: 2, name: "크림소스", is_basic_seasoning: false, is_always_available: false },
    { id: 3, name: "물", is_basic_seasoning: true, is_always_available: true },
    ...seasonings.map((name, index) => ({ id: index + 4, name, is_basic_seasoning: false, is_always_available: false })),
  ];
  const recipe_ingredients = [1, 2, 4, 5, 6, 7, 8].map((ingredient_id, index) => ({
    id: index + 1, recipe_id: 10, ingredient_id, is_optional: false,
  }));
  const { getRecipeRecommendations } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": { createClient: async () => clientFor("a", [inventory("a")], { ingredients, recipe_ingredients }) },
  });
  const result = await getRecipeRecommendations();
  assert.equal(result.recipes[0].coverage, 0.5); // 크림소스는 그대로 필수 재료다
  assert.deepEqual(result.recipes[0].missing_ingredient_ids, [2, 4, 5, 6, 7, 8]);
});

test("레시피에 쓰는 임박 재료의 이름을 번호와 같은 순서로 붙인다", async () => {
  const today = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const row = (ingredient_id, expires_at) => ({ ...inventory("a"), ingredient_id, expires_at });
  const run = async (inventories, overrides) => {
    const { getRecipeRecommendations } = loadModule("lib/recipe-recommendation-data", {
      "@/lib/supabase/server": { createClient: async () => clientFor("a", inventories, overrides) },
    });
    return (await getRecipeRecommendations()).recipes[0];
  };

  const both = await run([row(1, today), row(2, today)]);
  assert.deepEqual(both.uses_expiring_ids, [1, 2]);
  assert.deepEqual(both.expiring_ingredients, [{ ingredient_id: 1, name: "달걀" }, { ingredient_id: 2, name: "대파" }]);
  // 임박이 아닌 재료는 넣지 않는다
  assert.deepEqual((await run([row(1, today), row(2, "2999-12-31")])).expiring_ingredients, [{ ingredient_id: 1, name: "달걀" }]);
  assert.deepEqual((await run([row(1, null)])).expiring_ingredients, []);
  // 사전에 이름이 없는 재료는 그림에서만 빠지고 추천은 남는다
  const unnamed = await run([row(1, today), row(2, today)], {
    ingredients: [
      { id: 1, name: "달걀", is_basic_seasoning: false, is_always_available: false },
      { id: 3, name: "물", is_basic_seasoning: true, is_always_available: true },
    ],
  });
  assert.deepEqual(unnamed.uses_expiring_ids, [1, 2]);
  assert.deepEqual(unnamed.expiring_ingredients, [{ ingredient_id: 1, name: "달걀" }]);
});

test("비로그인은 추천 데이터를 읽지 않고 거절한다", async () => {
  let queried = false;
  const client = clientFor(null, []);
  client.from = () => { queried = true; throw new Error("조회하면 안 됨"); };
  const { getRecipeRecommendations, RecommendationUnauthorizedError } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": { createClient: async () => client },
  });
  await assert.rejects(getRecipeRecommendations(), RecommendationUnauthorizedError);
  assert.equal(queried, false);
});

test("인증 서버 일시 장애는 로그인 필요로 보지 않는다", async () => {
  let queried = false;
  const client = clientFor(null, []);
  client.auth.getUser = async () => ({
    data: { user: null },
    error: new supabaseJs.AuthRetryableFetchError("fetch failed", 0),
  });
  client.from = () => { queried = true; throw new Error("조회하면 안 됨"); };
  const { getRecipeRecommendations, RecommendationUnauthorizedError } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": { createClient: async () => client },
  });
  await assert.rejects(getRecipeRecommendations(), (error) => {
    assert.ok(!(error instanceof RecommendationUnauthorizedError));
    assert.ok(supabaseJs.isAuthRetryableFetchError(error.cause));
    return true;
  });
  assert.equal(queried, false);
});

test("재고는 있지만 추천이 없으면 빈 냉장고와 구분한다", async () => {
  const item = { ...inventory("a"), ingredient_id: 3 };
  const { getRecipeRecommendations } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": { createClient: async () => clientFor("a", [item]) },
  });
  assert.deepEqual(await getRecipeRecommendations(), { has_inventory: true, recipes: [] });
});

test("선택한 재료 중 하나가 든 추천만 남기고 기존 추천 순서를 지킨다", async () => {
  const client = clientFor("a", [inventory("a")], {
    recipes: [
      { id: 10, title: "달걀과 대파", image_url: null },
      { id: 11, title: "달걀만", image_url: null },
    ],
    recipe_ingredients: [
      { id: 1, recipe_id: 10, ingredient_id: 1, is_optional: false },
      { id: 2, recipe_id: 10, ingredient_id: 2, is_optional: false },
      { id: 3, recipe_id: 11, ingredient_id: 1, is_optional: false },
    ],
  });
  const { getRecipeRecommendations } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": { createClient: async () => client },
  });
  const all = await getRecipeRecommendations();
  assert.deepEqual(all.recipes.map((recipe) => recipe.recipe_id), [11, 10]);
  const filtered = await getRecipeRecommendations({ ingredientIds: [999, 2, 2, 3] });
  assert.deepEqual(filtered.recipes.map((recipe) => recipe.recipe_id), [10]);
  assert.deepEqual(filtered.filtered_ingredients, [
    { ingredient_id: 2, name: "대파" }, { ingredient_id: 3, name: "물" },
  ]);
  assert.deepEqual(await getRecipeRecommendations({ ingredientIds: [999] }), all);
});

test("선택 재료만 일치하면 필터 결과에서 제외한다", async () => {
  const client = clientFor("a", [inventory("a")], {
    recipe_ingredients: [
      { id: 1, recipe_id: 10, ingredient_id: 1, is_optional: false },
      { id: 2, recipe_id: 10, ingredient_id: 2, is_optional: true },
    ],
  });
  const { getRecipeRecommendations } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": { createClient: async () => client },
  });
  assert.equal((await getRecipeRecommendations()).recipes.length, 1);
  const filtered = await getRecipeRecommendations({ ingredientIds: [2] });
  assert.deepEqual(filtered.recipes, []);
  assert.deepEqual(filtered.filtered_ingredients, [{ ingredient_id: 2, name: "대파" }]);
});

test("재료가 더 필요한 레시피는 달라고 할 때만, 선택한 재료가 든 것만 붙인다", async () => {
  const names = ["달걀", "대파", "두부", "양파", "감자", "새우"];
  const ingredients = [
    ...names.map((name, index) => ({ id: index + 1, name, is_basic_seasoning: false, is_always_available: false })),
    { id: 7, name: "물", is_basic_seasoning: true, is_always_available: true },
  ];
  const lists = { 10: [3], 11: [3, 2, 4, 5], 12: [3, 2, 4], 13: [1, 2, 4], 14: [3, 2, 6], 15: [2, 4, 5, 3], 16: [3, 6] };
  const optional = new Set(["15-3"]);
  const recipe_ingredients = Object.entries(lists).flatMap(([recipe_id, ids]) => ids.map((ingredient_id) => ({
    recipe_id: Number(recipe_id), ingredient_id, is_optional: optional.has(`${recipe_id}-${ingredient_id}`),
  }))).map((row, index) => ({ id: index + 1, ...row }));
  const client = clientFor("a", [{ ...inventory("a"), ingredient_id: 3 }], {
    ingredients,
    recipe_ingredients,
    recipes: Object.keys(lists).map((id) => ({ id: Number(id), title: `레시피${id}`, image_url: null })),
    user_ingredient_prefs: [{ user_id: "a", ingredient_id: 6, kind: "excluded" }],
  });
  const { getRecipeRecommendations } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": { createClient: async () => client },
  });

  const plain = await getRecipeRecommendations({ ingredientIds: [3] });
  assert.ok(!("needs_more_recipes" in plain));
  const { needs_more_recipes, ...rest } = await getRecipeRecommendations({ ingredientIds: [3], includeNeedsMore: true });
  assert.deepEqual(rest, plain);
  assert.deepEqual(rest.recipes.map((recipe) => recipe.recipe_id), [10]);
  // 13은 두부가 없고, 14·16은 제외 재료(새우)가 있고, 15는 두부가 선택 재료다
  assert.deepEqual(needs_more_recipes.map((recipe) => recipe.recipe_id), [12, 11]);
  assert.equal(needs_more_recipes[0].title, "레시피12");
  assert.deepEqual(needs_more_recipes[0].missing_ingredients,
    [{ ingredient_id: 2, name: "대파", kind: "core" }, { ingredient_id: 4, name: "양파", kind: "core" }]);
  // 거를 재료가 없으면 전체 추천과 같다
  assert.ok(!("needs_more_recipes" in await getRecipeRecommendations({ ingredientIds: [999], includeNeedsMore: true })));
});

test("검색은 냉장고와 추천 조건을 보지 않고, 이름에 든 것과 부족한 재료가 적은 것부터 돌려준다", async () => {
  const names = ["달걀", "대파", "두부", "새우", "소금"];
  const ingredients = [
    ...names.map((name, index) => ({ id: index + 1, name, is_basic_seasoning: name === "소금", is_always_available: false })),
    { id: 7, name: "물", is_basic_seasoning: true, is_always_available: true },
  ];
  // 14는 추천에서 뺀 레시피, 15는 양념만 있어 추천에는 나오지 않는 레시피, 16은 새우가 선택 재료다
  const lists = { 10: [3, 2, 4], 11: [3, 2], 12: [3], 13: [1, 2, 4], 14: [3], 15: [5], 16: [1, 4] };
  const titles = { 11: "두부찜", 10: "두부새우탕", 15: "두부 양념" };
  const recipe_ingredients = Object.entries(lists).flatMap(([recipe_id, ids]) => ids.map((ingredient_id) => ({
    recipe_id: Number(recipe_id), ingredient_id, raw_text: `${names[ingredient_id - 1]} 10g`,
    is_optional: recipe_id === "16" && ingredient_id === 4,
  }))).map((row, index) => ({ id: index + 1, ...row }));
  const overrides = {
    ingredients,
    recipe_ingredients,
    ingredient_aliases: [{ id: 1, ingredient_id: 1, alias: "계란" }],
    recipes: Object.keys(lists).map((id) => ({
      id: Number(id), title: titles[id] ?? `레시피${id}`, image_url: null, is_recommendable: id !== "14",
    })),
    user_ingredient_prefs: [{ user_id: "a", ingredient_id: 4, kind: "excluded" }],
  };
  const { getRecipeRecommendations, searchRecipes } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": { createClient: async () => clientFor("a", [], overrides) },
  });
  const ids = async (query) => (await searchRecipes(query)).map((recipe) => recipe.recipe_id);

  // 이름에 두부가 든 15·11·10이 먼저이고, 재료에만 든 12는 부족한 재료가 적어도 뒤다
  assert.deepEqual(await ids("두부"), [15, 11, 10, 12]);
  assert.deepEqual(await ids("계란"), [16, 13]);
  assert.deepEqual(await ids("없는 이름"), []);

  const [bySeasoning, , withShrimp] = await searchRecipes("두부");
  assert.deepEqual(bySeasoning.missing_ingredients, [{ ingredient_id: 5, name: "소금", kind: "seasoning" }]);
  assert.deepEqual(bySeasoning.excluded_ingredients, []);
  // 제외 재료가 든 레시피는 빼지 않고 표시한다. 선택 재료여도 표시한다
  assert.deepEqual(withShrimp.excluded_ingredients, [{ ingredient_id: 4, name: "새우" }]);
  assert.deepEqual((await searchRecipes("레시피16"))[0].excluded_ingredients, [{ ingredient_id: 4, name: "새우" }]);
  // 추천에는 양념만 있는 레시피가 여전히 나오지 않고, 제외 재료 칸도 붙지 않는다
  const { recipes, needs_more_recipes } = await getRecipeRecommendations({ ingredientIds: [3, 5], includeNeedsMore: true });
  assert.deepEqual([...recipes, ...needs_more_recipes].map((recipe) => recipe.recipe_id), [12, 11]);
  assert.ok(needs_more_recipes.every((recipe) => !("excluded_ingredients" in recipe)));
});

test("고른 묶음에 든 재료도 추천에서 빼고 검색에 표시한다 (#285)", async () => {
  const names = ["달걀", "새우", "바지락", "멸치", "두부"];
  const overrides = {
    ingredients: [
      ...names.map((name, index) => ({ id: index + 1, name, is_basic_seasoning: false, is_always_available: false })),
      { id: 7, name: "물", is_basic_seasoning: true, is_always_available: true },
    ],
    // 11~14는 새우, 바지락, 멸치, 두부가 하나씩 든다. 10은 달걀뿐이다
    recipes: [10, 11, 12, 13, 14].map((id) => ({ id, title: `레시피${id}`, image_url: "https://example.com/a.png" })),
    recipe_ingredients: [[10, 1], [11, 1], [11, 2], [12, 1], [12, 3], [13, 1], [13, 4], [14, 1], [14, 5]]
      .map(([recipe_id, ingredient_id], index) => ({ id: index + 1, recipe_id, ingredient_id, is_optional: false, raw_text: "" })),
    profiles: [{ id: "a", onboarded_at: null }],
  };
  const load = (groups, prefs = []) => loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": {
      createClient: async () => clientFor("a", [inventory("a")], {
        ...overrides,
        user_ingredient_prefs: prefs.map((ingredient_id) => ({ user_id: "a", ingredient_id, kind: "excluded" })),
        user_excluded_groups: groups.map(([group_key, off_ingredient_ids = [], user_id = "a"]) => ({ user_id, group_key, off_ingredient_ids })),
      }),
    },
  });
  const recommended = async (...args) => (await load(...args).getRecipeRecommendations()).recipes.map((recipe) => recipe.recipe_id).sort();

  assert.deepEqual(await recommended([]), [10, 11, 12, 13, 14]);
  assert.deepEqual(await recommended([["seafood"]]), [10, 14]);
  // 조개류만 고르면 새우가 든 레시피는 그대로다
  assert.deepEqual(await recommended([["shellfish"]]), [10, 11, 13, 14]);
  // 해산물에서 멸치를 끄면 멸치가 든 레시피는 나온다
  assert.deepEqual(await recommended([["seafood", [4]]]), [10, 13, 14]);
  // 하나씩 고른 재료와 같이 빠지고, 다른 사람이 고른 묶음은 상관없다
  assert.deepEqual(await recommended([["shellfish"], ["egg", [], "b"]], [5]), [10, 11, 13]);

  const [found] = await load([["seafood"]]).searchRecipes("레시피11");
  assert.deepEqual(found.excluded_ingredients, [{ ingredient_id: 2, name: "새우" }]);
});

test("검색도 사전에 연결되지 않은 재료를 부족한 재료로 세고 카드에 이름을 보여 준다", async () => {
  const unmatched = (id, recipe_id, recipe_name, is_unmatched_seasoning = null) =>
    ({ id, recipe_id, ingredient_id: null, recipe_name, raw_text: `${recipe_name} 10g`, is_unmatched_seasoning, is_optional: false });
  const overrides = {
    recipes: [10, 11, 12].map((id) => ({ id, title: `더덕 요리 ${id}`, image_url: null })),
    recipe_ingredients: [
      unmatched(1, 10, "더덕"), unmatched(2, 10, "인삼"),
      unmatched(3, 11, "더덕"),
      unmatched(4, 12, "맛술", true), // 계산에서 빼는 양념만 있다
    ],
  };
  const { getRecipeRecommendations, searchRecipes } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": { createClient: async () => clientFor("a", [], overrides) },
  });
  const found = await searchRecipes("더덕");
  assert.deepEqual(found.map((recipe) => recipe.recipe_id), [12, 11, 10]);
  assert.deepEqual(found.map((recipe) => recipe.missing_ingredients.map(({ name }) => name)), [[], ["더덕"], ["더덕", "인삼"]]);
  assert.deepEqual((await getRecipeRecommendations()).recipes, []);
});

test("검색도 냉장고에 있는 못 먹는 재료를 가진 것으로 세지 않는다", async () => {
  const names = ["전복", "새우", "소라", "두부"];
  const group = { alternative_group: "seafood", alternative_group_minimum: 2 };
  const recipe_ingredients = [
    ...[1, 2, 3].map((ingredient_id) => ({ recipe_id: 10, ingredient_id, ...group })),
    // 11은 묶음이 아닌 필수 재료로 새우를 쓴다
    ...[4, 2].map((ingredient_id) => ({ recipe_id: 11, ingredient_id })),
  ].map((row, index) => ({ id: index + 1, raw_text: `${names[row.ingredient_id - 1]} 10g`, is_optional: false, ...row }));
  const overrides = {
    ingredients: [
      ...names.map((name, index) => ({ id: index + 1, name, is_basic_seasoning: false, is_always_available: false })),
      { id: 7, name: "물", is_basic_seasoning: true, is_always_available: true },
    ],
    recipes: [{ id: 10, title: "모듬해물찜", image_url: null }, { id: 11, title: "두부새우탕", image_url: null }],
    recipe_ingredients,
    user_ingredient_prefs: [{ user_id: "a", ingredient_id: 2, kind: "excluded" }],
  };
  const stock = [1, 2, 4].map((ingredient_id) => ({ ...inventory("a"), ingredient_id }));
  const { getRecipeRecommendations, searchRecipes } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": { createClient: async () => clientFor("a", stock, overrides) },
  });

  const [steamed] = await searchRecipes("모듬해물찜");
  assert.deepEqual(steamed.missing_ingredients, [{ ingredient_id: null, name: "전복·소라 중 2개", kind: "core" }]);
  assert.deepEqual(steamed.excluded_ingredients, [{ ingredient_id: 2, name: "새우" }]);
  // 추천 카드와 부족한 재료가 같다
  const { recipes } = await getRecipeRecommendations();
  assert.deepEqual(recipes.map((recipe) => recipe.recipe_id), [10]);
  assert.deepEqual(recipes[0].missing_ingredients, steamed.missing_ingredients);

  const [soup] = await searchRecipes("두부새우탕");
  assert.deepEqual(soup.missing_ingredients, [{ ingredient_id: 2, name: "새우", kind: "core" }]);
});

test("비로그인은 검색도 거절한다", async () => {
  const { searchRecipes, RecommendationUnauthorizedError } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": { createClient: async () => clientFor(null, []) },
  });
  await assert.rejects(searchRecipes("두부"), RecommendationUnauthorizedError);
});

test("사전에 없는 번호를 버린 뒤 유효한 번호 앞 10개만 쓴다", async () => {
  const ingredients = Array.from({ length: 12 }, (_, index) => ({
    id: index + 1, name: `재료${index + 1}`, is_basic_seasoning: false, is_always_available: index === 11,
  }));
  const { getRecipeRecommendations } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": {
      createClient: async () => clientFor("a", [inventory("a")], { ingredients }),
    },
  });
  const result = await getRecipeRecommendations({ ingredientIds: [999, ...ingredients.map(({ id }) => id)] });
  assert.deepEqual(result.filtered_ingredients.map(({ ingredient_id }) => ingredient_id),
    Array.from({ length: 10 }, (_, index) => index + 1));
});

test("항상 있는 재료 칸으로 물 번호를 정해 부족 목록에서 뺀다", async () => {
  const client = clientFor("a", [inventory("a")], {
    ingredients: [
      { id: 1, name: "달걀", is_basic_seasoning: false, is_always_available: false },
      { id: 2, name: "물", is_basic_seasoning: true, is_always_available: false },
      { id: 3, name: "상시 재료", is_basic_seasoning: true, is_always_available: true },
    ],
    recipe_ingredients: [
      { id: 1, recipe_id: 10, ingredient_id: 1, is_optional: false },
      { id: 2, recipe_id: 10, ingredient_id: 2, is_optional: false },
      { id: 3, recipe_id: 10, ingredient_id: 3, is_optional: false },
    ],
  });
  const { getRecipeRecommendations } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": { createClient: async () => client },
  });
  const result = await getRecipeRecommendations();
  assert.deepEqual(result.recipes[0].missing_ingredients, [{ ingredient_id: 2, name: "물", kind: "seasoning" }]);
});

test("레시피 재료가 1000행을 넘어도 잘리지 않고 끝까지 읽는다", async () => {
  // 레시피 1200개 × 재료 2개 = 2400행. 1000행에서 잘리면 뒤쪽 레시피가 추천에서 빠진다.
  const recipes = Array.from({ length: 1200 }, (_, index) => ({ id: index + 1, title: `레시피${index + 1}`, image_url: null }));
  const recipe_ingredients = recipes.flatMap((recipe, index) => [
    { id: index * 2 + 1, recipe_id: recipe.id, ingredient_id: 1, is_optional: false },
    { id: index * 2 + 2, recipe_id: recipe.id, ingredient_id: 2, is_optional: false },
  ]);
  const { getRecipeRecommendations } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": { createClient: async () => clientFor("a", [inventory("a")], { recipes, recipe_ingredients }) },
  });
  const result = await getRecipeRecommendations();
  assert.equal(result.recipes.length, 1200);
  assert.ok(result.recipes.every((recipe) => recipe.coverage === 0.5));
});

test("서버 상한이 쪽 크기보다 작아 행이 빠지면 조용히 넘어가지 않고 오류를 낸다", async () => {
  const { fetchAllRows } = loadModule("lib/supabase/fetch-all-rows", {});
  const from = fakeTables({ items: Array.from({ length: 1500 }, (_, index) => ({ id: index + 1 })) }, 500);
  const result = await fetchAllRows((start, end) => from("items").select("id", { count: "exact" }).order("id").range(start, end));
  assert.equal(result.data, null);
  assert.match(result.error.message, /1000\/1500/);
});

test("API가 비로그인에 401을 반환한다", async () => {
  const { GET } = loadModule("app/api/recipes/recommend/route", {
    "next/server": { connection: async () => {} },
    "@/lib/recipe-recommendation-data": {
      getRecipeRecommendations: async () => { throw new Error("unauthorized"); },
      RecommendationUnauthorizedError: Error,
    },
  });
  const response = await GET(new Request("http://localhost/api/recipes/recommend"));
  assert.equal(response.status, 401);
});

test("API가 주소의 재료 번호와 출처를 정리해 추천 함수에 넘긴다", async () => {
  let received;
  const { GET } = loadModule("app/api/recipes/recommend/route", {
    "next/server": { connection: async () => {} },
    "@/lib/recipe-recommendation-data": {
      getRecipeRecommendations: async (options) => { received = options; return { has_inventory: true, recipes: [] }; },
      RecommendationUnauthorizedError: class extends Error {},
    },
  });
  const response = await GET(new Request("http://localhost/api/recipes/recommend?ingredients=2,abc,2,999&source=sns"));
  assert.equal(response.status, 200);
  assert.deepEqual(received, { ingredientIds: [2, 999], source: "sns" });
});

test("사전에 없는 레시피 재료를 이름이 같은 내 재료와 잇는다 (#303)", async () => {
  const ingredients = [
    { id: 1, name: "달걀", is_basic_seasoning: false, is_always_available: false },
    { id: 3, name: "물", is_basic_seasoning: true, is_always_available: true },
  ];
  const ginseng = { id: 900, name: "인삼", is_basic_seasoning: false, is_always_available: false };
  const base = {
    ingredients,
    recipes: [{ id: 10, title: "인삼닭살찜", image_url: null }, { id: 11, title: "수삼 냉채", image_url: null }],
    recipe_ingredients: [
      { id: 1, recipe_id: 10, ingredient_id: 1, is_optional: false, raw_text: "달걀 1개" },
      { id: 2, recipe_id: 10, ingredient_id: null, is_optional: false, recipe_name: "인삼", raw_text: "인삼(50g)" },
      { id: 3, recipe_id: 11, ingredient_id: 1, is_optional: false, raw_text: "달걀 1개" },
      { id: 4, recipe_id: 11, ingredient_id: null, is_optional: false, recipe_name: "수삼", raw_text: "수삼 10g" },
    ],
  };
  const links = { ingredients: [...ingredients, ginseng], my_recipe_ingredient_links: [{ recipe_ingredient_id: 2, ingredient_id: 900 }] };
  const stock = (ingredient_id) => ({ user_id: "a", status: "active", ingredient_id, quantity: 100, unit: "g", expires_at: null });
  const run = async (inventory, overrides = {}) => {
    const mod = loadModule("lib/recipe-recommendation-data", {
      "@/lib/supabase/server": { createClient: async () => clientFor("a", inventory, { ...base, ...overrides }) },
    });
    const { recipes } = await mod.getRecipeRecommendations();
    return { mod, byId: Object.fromEntries(recipes.map((recipe) => [recipe.recipe_id, recipe])) };
  };

  // 추가한 재료가 없으면 이름만 있는 부족한 재료로 센다
  const before = await run([stock(1)]);
  assert.deepEqual(before.byId[10].missing_ingredients, [{ ingredient_id: null, name: "인삼", kind: "core" }]);
  assert.deepEqual(before.byId[11].missing_ingredients, [{ ingredient_id: null, name: "수삼", kind: "core" }]);

  // 추가했지만 냉장고에 없으면 부족하고, 있으면 가진 재료다. 수삼은 그대로다
  const empty = await run([stock(1)], links);
  assert.deepEqual(empty.byId[10].missing_ingredients, [{ ingredient_id: 900, name: "인삼", kind: "core" }]);
  assert.deepEqual(empty.byId[11], before.byId[11]);
  const held = await run([stock(1), stock(900)], links);
  assert.deepEqual([held.byId[10].missing_ingredients, held.byId[10].coverage], [[], 1]);
  assert.deepEqual(held.byId[11], before.byId[11]);

  // 재료로 거르기와 검색도 이은 번호를 쓴다
  const filtered = await held.mod.getRecipeRecommendations({ ingredientIds: [900] });
  assert.deepEqual(filtered.recipes.map(({ recipe_id }) => recipe_id), [10]);
  assert.deepEqual((await held.mod.searchRecipes("인삼")).map(({ recipe_id }) => recipe_id), [10]);

  // 사전을 읽은 뒤에 추가된 재료는 이름을 모르므로 잇지 않는다
  const late = await run([stock(1)], { my_recipe_ingredient_links: links.my_recipe_ingredient_links });
  assert.deepEqual(late.byId[10], before.byId[10]);
});
