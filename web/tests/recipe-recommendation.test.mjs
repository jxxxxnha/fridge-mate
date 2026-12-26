import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src");
const cache = new Map();
function loadTs(relativePath) {
  if (cache.has(relativePath)) return cache.get(relativePath).exports;
  const source = fs.readFileSync(path.join(srcDir, `${relativePath}.ts`), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  cache.set(relativePath, mod);
  new Function("module", "exports", "require", js)(mod, mod.exports, (specifier) => {
    if (specifier.startsWith("@/")) return loadTs(specifier.slice(2));
    throw new Error(`읽지 못하는 경로: ${specifier}`);
  });
  return mod.exports;
}

const { recommendRecipes } = loadTs("lib/recipe-recommendation");
const TODAY = "2026-12-12";
const item = (ingredient_id, expires_at = null) => ({ ingredient_id, quantity: 1, unit: "개", expires_at });
const recipe = (recipe_id, ids, optional = []) => ({
  recipe_id,
  ingredients: ids.map((ingredient_id) => ({ ingredient_id, is_optional: optional.includes(ingredient_id) })),
});
const input = (overrides = {}) => ({
  inventory: [item(1), item(2, "2026-12-14")],
  basic_seasoning_ids: [40, 43], staple_ids: [], excluded_ids: [], water_ingredient_id: 43,
  recipes: [], ingredient_names: { 1: "달걀", 2: "대파", 3: "양파", 4: "두부", 40: "참기름", 41: "간장" },
  ...overrides,
});

test("제외 재료와 절반 미만 보유 레시피를 거른다", () => {
  const result = recommendRecipes(input({
    excluded_ids: [4],
    recipes: [recipe(1, [1, 4]), recipe(2, [1, 3, 4]), recipe(3, [1, 3, 5, null])],
  }), TODAY);
  assert.deepEqual(result.recipes, []);
});

test("임박 재료가 점수를 올리고 양념은 부족 목록에만 들어간다", () => {
  const result = recommendRecipes(input({
    recipes: [recipe(9, [1, 3, 40, 43, 4], [4]), recipe(2, [2, 3, 40, 43])],
  }), TODAY);
  assert.deepEqual(result.recipes.map((r) => r.recipe_id), [2, 9]);
  assert.deepEqual(result.recipes[0].missing_ingredient_ids, [3, 40]);
  assert.deepEqual(result.recipes[0].uses_expiring_ids, [2]);
  assert.equal(result.recipes[0].reason, "임박 재료 1개 활용 · 부족 재료 1개(양파)");
  assert.equal(result.recipes[0].coverage, 0.5);
});

test("임박 재료가 여럿이어도 가점은 한 번만 준다", () => {
  const result = recommendRecipes(input({
    inventory: [item(1, "2026-12-14"), item(2, "2026-12-13")],
    recipes: [recipe(1, [1, 2]), recipe(2, [1])],
  }), TODAY);
  assert.deepEqual(result.recipes.map((r) => r.score), [0.9, 0.9]);
  assert.deepEqual(result.recipes[0].uses_expiring_ids, [1, 2]);
});

test("체크하지 않았어도 냉장고에 있는 기본 양념은 부족 목록에 넣지 않는다", () => {
  const result = recommendRecipes(input({
    inventory: [item(1), item(40)],
    basic_seasoning_ids: [40, 41, 43],
    recipes: [recipe(1, [1, 40, 41, 43])],
  }), TODAY);
  assert.deepEqual(result.recipes[0].missing_ingredient_ids, [41]);
  assert.equal(result.recipes[0].reason, "임박 재료 0개 활용 · 부족 재료 0개");
});

test("레시피 양념은 보유 비율과 부족 개수에서 빼고 부족 목록에는 남긴다", () => {
  const result = recommendRecipes(input({
    inventory: [item(1)],
    recipe_seasoning_ids: [44],
    ingredient_names: { 44: "우스터소스" },
    recipes: [recipe(1, [1, 44])],
  }), TODAY);
  assert.equal(result.recipes[0].coverage, 1);
  assert.equal(result.recipes[0].score, 0.6);
  assert.equal(result.recipes[0].reason, "임박 재료 0개 활용 · 부족 재료 0개");
  assert.deepEqual(result.recipes[0].missing_ingredient_ids, [44]);
});

test("빈 냉장고, 지난 재료, 필수 재료 0개를 처리한다", () => {
  assert.deepEqual(recommendRecipes(input({ inventory: [], recipes: [recipe(1, [1])] }), TODAY), { recipes: [] });
  const result = recommendRecipes(input({
    inventory: [item(1, "2026-12-11")],
    recipes: [recipe(1, [1]), recipe(2, [40, 43]), recipe(3, [null, 40])],
  }), TODAY);
  assert.deepEqual(result, { recipes: [] });
});

test("같은 점수에서는 부족 재료 수, 그다음 레시피 번호로 정렬한다", () => {
  const result = recommendRecipes(input({
    inventory: [item(1), item(2, "2026-12-14"), item(6), item(7), item(8)],
    ingredient_names: { 3: "양파", 4: "두부", 5: "감자" },
    recipes: [recipe(8, [1, 2, 3, 4, 5, 6, 7, 8]), recipe(5, [1, 2, 3, 4, 5, 6, 7, 8]), recipe(4, [1])],
  }), TODAY);
  assert.deepEqual(result.recipes.map((r) => r.score), [0.6, 0.6, 0.6]);
  assert.deepEqual(result.recipes.map((r) => r.recipe_id), [4, 5, 8]);
});

test("같은 가진 비율에서는 부족 재료가 더 많아도 임박 재료를 쓰는 레시피가 앞선다", () => {
  const result = recommendRecipes(input({
    inventory: [item(1, "2026-12-14"), item(2), item(3), item(4), item(5)],
    ingredient_names: Object.fromEntries(Array.from({ length: 10 }, (_, index) => [index + 1, `재료${index + 1}`])),
    recipes: [recipe(2, [2, 6]), recipe(10, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])],
  }), TODAY);
  assert.deepEqual(result.recipes.map((r) => r.recipe_id), [10, 2]);
});

test("부족한 재료의 이름이 없는 레시피만 건너뛰고 나머지는 추천한다", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const result = recommendRecipes(input({
    basic_seasoning_ids: [40, 41, 43],
    ingredient_names: { 2: "대파" },
    recipes: [recipe(1, [1, 3]), recipe(2, [1, 41]), recipe(3, [1, 2])],
  }), TODAY);
  assert.deepEqual(result.recipes.map((r) => r.recipe_id), [3]);
  assert.equal(warn.mock.callCount(), 2);
  assert.match(warn.mock.calls[0].arguments[0], /레시피 1 건너뜀: 재료 3의 이름이 없다/);
});

test("설계 문서 6-5의 입력 예시와 출력 예시가 일치한다", () => {
  const result = recommendRecipes({
    inventory: [
      { ingredient_id: 1, quantity: 10, unit: "개", expires_at: "2026-12-20" },
      { ingredient_id: 5, quantity: 1, unit: "단", expires_at: "2026-12-14" },
    ],
    basic_seasoning_ids: [40, 41, 42, 43],
    staple_ids: [40, 41, 42],
    excluded_ids: [77],
    water_ingredient_id: 43,
    recipes: [recipe(3, [1, 5, 12, 43])],
    ingredient_names: { 1: "달걀", 12: "대파", 43: "물" },
  }, TODAY);
  assert.deepEqual(result, { recipes: [{
    recipe_id: 3, score: 0.65, coverage: 0.67,
    missing_ingredient_ids: [12], uses_expiring_ids: [5],
    reason: "임박 재료 1개 활용 · 부족 재료 1개(대파)",
  }] });
});
