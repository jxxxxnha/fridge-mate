import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src");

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
    if (specifier in mocks) return mocks[specifier];
    if (specifier.startsWith("@/")) return loadModule(specifier.slice(2), mocks, cache);
    throw new Error(`읽지 못하는 경로: ${specifier}`);
  });
  return mod.exports;
}

function clientFor(userId, inventories) {
  const rows = {
    inventory: inventories,
    user_ingredient_prefs: [],
    ingredients: [
      { id: 1, name: "달걀", is_basic_seasoning: false },
      { id: 2, name: "대파", is_basic_seasoning: false },
      { id: 3, name: "물", is_basic_seasoning: true },
    ],
    recipes: [{ id: 10, title: "달걀 요리", image_url: null }],
    recipe_ingredients: [
      { recipe_id: 10, ingredient_id: 1, is_optional: false },
      { recipe_id: 10, ingredient_id: 2, is_optional: false },
    ],
  };
  return {
    auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null }, error: null }) },
    from(table) {
      let selected = rows[table];
      const query = {
        select() { return query; },
        eq(column, value) { selected = selected.filter((row) => row[column] === value); return query; },
        then(resolve, reject) { return Promise.resolve({ data: selected, error: null }).then(resolve, reject); },
      };
      return query;
    },
  };
}

const inventory = (user_id, status = "active") => ({
  user_id, status, ingredient_id: 1, quantity: 1, unit: "개", expires_at: null,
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
  assert.deepEqual(first.recipes[0].missing_ingredients, [{ ingredient_id: 2, name: "대파" }]);

  userId = "b";
  assert.deepEqual(await getRecipeRecommendations(), { has_inventory: false, recipes: [] });
  userId = "a";
  inventories[0].status = "consumed";
  assert.deepEqual(await getRecipeRecommendations(), { has_inventory: false, recipes: [] });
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

test("재고는 있지만 추천이 없으면 빈 냉장고와 구분한다", async () => {
  const item = { ...inventory("a"), ingredient_id: 3 };
  const { getRecipeRecommendations } = loadModule("lib/recipe-recommendation-data", {
    "@/lib/supabase/server": { createClient: async () => clientFor("a", [item]) },
  });
  assert.deepEqual(await getRecipeRecommendations(), { has_inventory: true, recipes: [] });
});

test("API가 비로그인에 401을 반환한다", async () => {
  const { GET } = loadModule("app/api/recipes/recommend/route", {
    "next/server": { connection: async () => {} },
    "@/lib/recipe-recommendation-data": {
      getRecipeRecommendations: async () => { throw new Error("unauthorized"); },
      RecommendationUnauthorizedError: Error,
    },
  });
  const response = await GET();
  assert.equal(response.status, 401);
});
