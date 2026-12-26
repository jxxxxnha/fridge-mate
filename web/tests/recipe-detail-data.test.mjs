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

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);

const egg = { id: 1, name: "달걀", category: "egg_dairy", is_basic_seasoning: false, ingredient_unit_conversions: [] };
const onion = {
  id: 2, name: "양파", category: "vegetable", is_basic_seasoning: false,
  ingredient_unit_conversions: [{ ingredient_id: 2, unit: "개", amount: 200, base_unit: "g" }],
};
const milk = { id: 3, name: "우유", category: "egg_dairy", is_basic_seasoning: false, ingredient_unit_conversions: [] };
const row = (id, ingredient, quantity, unit) => ({
  id, ingredient_id: ingredient.id, raw_text: ingredient.name, quantity, unit, is_optional: false, ingredient,
});

function clientFor(inventory, recipeIngredients = [row(1, onion, 0.5, "개"), row(2, egg, 2, "개"), row(3, milk, 0.3, "L")], links = []) {
  const tables = {
    recipes: { title: "양파달걀볶음", image_url: null, servings: 1, steps: ["볶는다"] },
    recipe_ingredients: recipeIngredients,
    my_recipe_ingredient_links: links,
    inventory,
    user_ingredient_prefs: [],
  };
  return {
    auth: { getUser: async () => ({ data: { user: { id: "a" } } }) },
    from(table) {
      const result = { data: tables[table], error: null };
      const query = {
        select() { return query; },
        eq() { return query; },
        order() { return query; },
        maybeSingle() { return Promise.resolve(result); },
        then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
      };
      return query;
    },
  };
}

const stock = (ingredient_id, quantity, unit, expires_at = null) => ({ ingredient_id, quantity, unit, expires_at });

async function detailWith(inventory, recipeIngredients, links) {
  const { getRecipeDetail } = loadModule("lib/recipe-detail-data", {
    "@/lib/supabase/server": { createClient: async () => clientFor(inventory, recipeIngredients, links) },
  });
  return getRecipeDetail(1);
}

test("레시피 원문을 보존하고 보유 판정에는 사전 재료 번호를 쓴다", async () => {
  const recipeRow = { ...row(1, onion, 0.5, "개"), raw_text: "●볶음: 햇양파 0.5개" };
  const detail = await detailWith([stock(2, 1, "개")], [recipeRow]);
  assert.equal(detail.have[0].rawText, recipeRow.raw_text);
  assert.equal(detail.have[0].name, "양파");
  assert.equal(detail.have[0].state, "enough");
});

test("필요한 양과 가진 양을 같은 기준 단위로 보여 주고 레시피 원래 단위는 괄호로 덧붙인다", async () => {
  const detail = await detailWith([stock(2, 80, "g")]);
  const onionRow = detail.missing.find((item) => item.name === "양파");
  assert.equal(onionRow.state, "short");
  assert.equal(onionRow.needed, "100g(0.5개)");
  assert.equal(onionRow.held, "80g");
});

test("환산한 합계는 소수 첫째 자리까지만 보여 준다", async () => {
  const detail = await detailWith([stock(3, 0.1, "L"), stock(3, 0.2, "L")]);
  const milkRow = detail.have.find((item) => item.name === "우유");
  assert.equal(milkRow.state, "enough");
  assert.equal(milkRow.needed, "300ml(0.3L)");
  assert.equal(milkRow.held, "300ml");
});

test("소비기한이 지난 재료는 가진 것으로 세지 않는다", async () => {
  const detail = await detailWith([stock(1, 10, "개", yesterday), stock(1, 1, "개", today)]);
  const eggRow = detail.missing.find((item) => item.name === "달걀");
  assert.equal(eggRow.state, "short");
  assert.equal(eggRow.needed, "2개");
  assert.equal(eggRow.held, "1개");
});

test("사전에 없는 재료를 이름이 같은 내 재료와 이어 보여 준다 (#303)", async () => {
  const unlinked = (id, raw_text, quantity, unit) => ({ id, ingredient_id: null, raw_text, quantity, unit, is_optional: false, ingredient: null });
  const rows = [row(1, egg, 1, "개"), unlinked(2, "인삼(50g)", 50, "g"), unlinked(3, "수삼 10g", 10, "g"), unlinked(4, "인삼(2뿌리)", 2, "뿌리")];
  const link = (recipe_ingredient_id) => ({ recipe_ingredient_id, ingredient_id: 900, name: "인삼", category: "vegetable" });

  const grams = await detailWith([stock(900, 100, "g")], rows.slice(0, 3), [link(2)]);
  const ginseng = grams.have.find((item) => item.name === "인삼");
  assert.deepEqual([ginseng.rawText, ginseng.needed, ginseng.held, ginseng.state], ["인삼(50g)", "50g", "100g", "enough"]);
  assert.deepEqual(grams.unknown.map((item) => item.rawText), ["수삼 10g"]);
  assert.deepEqual(grams.cookingIngredients, [{ ingredientId: 900, name: "인삼", mode: "quantity", quantity: 50, unit: "g" }]);

  // 뿌리는 환산할 수 없어 "다 썼다"로만 처리한다
  const roots = await detailWith([stock(900, 100, "g")], [rows[3]], [link(4)]);
  assert.equal(roots.have[0].state, "present");
  assert.deepEqual(roots.cookingIngredients, [{ ingredientId: 900, name: "인삼", mode: "all", quantity: null, unit: null }]);

  // 공식 재료와 이어진 행은 건드리지 않는다
  const official = await detailWith([stock(1, 2, "개")], [rows[0]], [{ ...link(1) }]);
  assert.equal(official.have[0].name, "달걀");
});
