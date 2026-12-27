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

test("대체 그룹은 하나만 보유해도 충족하고 없으면 부족 조건 하나로 센다", () => {
  const ingredients = [
    { ingredient_id: 1, is_optional: false },
    { ingredient_id: 3, is_optional: false, alternative_group: "mushroom" },
    { ingredient_id: 4, is_optional: false, alternative_group: "mushroom" },
  ];
  const data = { recipes: [{ recipe_id: 20, ingredients }],
    ingredient_names: { 1: "가지", 3: "새송이버섯", 4: "표고버섯" } };
  const missing = recommendRecipes(input({ ...data, inventory: [item(1)] }), TODAY).recipes[0];
  assert.equal(missing.coverage, 0.5);
  assert.deepEqual(missing.missing_alternative_names, ["새송이버섯 또는 표고버섯"]);
  assert.equal(missing.reason, "임박 재료 0개 활용 · 부족 재료 1개(새송이버섯 또는 표고버섯)");
  const owned = recommendRecipes(input({ ...data, inventory: [item(1), item(3)] }), TODAY).recipes[0];
  assert.equal(owned.coverage, 1);
  assert.deepEqual(owned.missing_ingredient_ids, []);
  assert.deepEqual(owned.missing_alternative_names, undefined);
});

test("대체 그룹의 한 재료가 제외돼도 다른 재료로 만들 수 있다", () => {
  const ingredients = [
    { ingredient_id: 1, is_optional: false },
    { ingredient_id: 3, is_optional: false, alternative_group: "mushroom" },
    { ingredient_id: 4, is_optional: false, alternative_group: "mushroom" },
  ];
  const data = { recipes: [{ recipe_id: 20, ingredients }],
    ingredient_names: { 1: "가지", 3: "새송이버섯", 4: "표고버섯" } };
  assert.equal(recommendRecipes(input({ ...data, inventory: [item(1), item(4)], excluded_ids: [3] }), TODAY).recipes.length, 1);
  assert.equal(recommendRecipes(input({ ...data, inventory: [item(1)], excluded_ids: [3, 4] }), TODAY).recipes.length, 0);
});

test("모듬 재료는 그룹에서 필요한 종류 수만큼 보유해야 충족한다", () => {
  const ingredients = [
    { ingredient_id: 1, is_optional: false },
    ...[3, 4, 5].map((ingredient_id) => ({
      ingredient_id, is_optional: false, alternative_group: "mixed",
      alternative_group_minimum: 2,
    })),
  ];
  const data = { recipes: [{ recipe_id: 21, ingredients }],
    ingredient_names: { 1: "고기", 3: "버섯", 4: "연근", 5: "브로콜리" } };
  const one = recommendRecipes(input({ ...data, inventory: [item(1), item(3)] }), TODAY).recipes[0];
  assert.equal(one.coverage, 0.67);
  assert.deepEqual(one.missing_alternative_names, ["버섯·연근·브로콜리 중 2개"]);
  assert.match(one.reason, /부족 재료 1개/);
  const two = recommendRecipes(input({ ...data, inventory: [item(1), item(3), item(4)] }), TODAY).recipes[0];
  assert.equal(two.coverage, 1);
  assert.deepEqual(two.missing_alternative_names, undefined);
  assert.equal(recommendRecipes(input({ ...data, excluded_ids: [4, 5], inventory: [item(1), item(3)] }), TODAY).recipes.length, 0);
});

test("제외 재료는 모듬 그룹의 보유 수와 부족 후보·임박 가점에서 빠진다", () => {
  const ingredients = [
    { ingredient_id: 1, is_optional: false },
    ...[3, 4, 5].map((ingredient_id) => ({ ingredient_id, is_optional: false,
      alternative_group: "seafood", alternative_group_minimum: 2 })),
  ];
  const result = recommendRecipes(input({
    recipes: [{ recipe_id: 31, ingredients }],
    ingredient_names: { 1: "대파", 3: "전복", 4: "새우", 5: "소라" },
    inventory: [item(1), item(3), item(4, "2026-12-14")],
    excluded_ids: [4],
  }), TODAY).recipes[0];
  assert.equal(result.coverage, 0.67);
  assert.deepEqual(result.missing_alternative_names, ["전복·소라 중 2개"]);
  assert.deepEqual(result.uses_expiring_ids, []);
  assert.match(result.reason, /부족 재료 1개/);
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

test("미연결 필수 재료는 부족으로 세고 미연결 양념은 계산에서 뺀다", () => {
  const result = recommendRecipes(input({
    inventory: [item(1), item(2)],
    recipes: [
      { recipe_id: 1, ingredients: [
        { ingredient_id: 1, is_optional: false },
        { ingredient_id: 2, is_optional: false },
        { ingredient_id: null, recipe_name: "더덕", is_unmatched_seasoning: false, is_optional: false },
        { ingredient_id: null, recipe_name: "맛술", is_unmatched_seasoning: true, is_optional: false },
      ] },
      { recipe_id: 2, ingredients: [
        { ingredient_id: 1, is_optional: false },
        { ingredient_id: null, recipe_name: "맛술", is_unmatched_seasoning: true, is_optional: false },
      ] },
    ],
  }), TODAY);
  assert.deepEqual(result.recipes.map((row) => row.recipe_id), [2, 1]);
  assert.equal(result.recipes[0].coverage, 1);
  assert.deepEqual(result.recipes[0].missing_unmatched_names, []);
  assert.equal(result.recipes[1].coverage, 0.67);
  assert.deepEqual(result.recipes[1].missing_unmatched_names, ["더덕"]);
  assert.match(result.recipes[1].reason, /부족 재료 1개\(더덕\)/);
});

test("계산에서 빼는 양념은 직접 추가한 재료와 이어져도 세지 않는다 (#303)", () => {
  const recipe = (ingredient_id) => ({ recipe_id: 1, ingredients: [
    { ingredient_id: 1, is_optional: false },
    { ingredient_id: 2, is_optional: false },
    { ingredient_id, recipe_name: "맛술", is_unmatched_seasoning: true, is_optional: false },
  ] });
  const run = (ingredient_id, inventory) => recommendRecipes(input({
    inventory, recipes: [recipe(ingredient_id)], ingredient_names: { 1: "달걀", 2: "양파", 900: "맛술" },
  }), TODAY).recipes[0];

  const before = run(null, [item(1)]);
  assert.equal(before.coverage, 0.5);
  // 맛술을 추가만 했을 때도, 냉장고에 넣었을 때도 추가하기 전과 같다
  assert.deepEqual(run(900, [item(1)]), before);
  assert.deepEqual(run(900, [item(1), item(900)]), before);
});

test("미연결 재료 때문에 가진 비율이 절반 미만이면 추천에서 뺀다", () => {
  const result = recommendRecipes(input({
    inventory: [item(1)],
    recipes: [{ recipe_id: 1, ingredients: [
      { ingredient_id: 1, is_optional: false },
      { ingredient_id: null, recipe_name: "더덕", is_optional: false },
      { ingredient_id: null, recipe_name: "인삼", is_optional: false },
    ] }],
  }), TODAY);
  assert.deepEqual(result.recipes, []);
});

test("양념 여부를 아직 모르면 null로 두고 부족한 재료로 센다", () => {
  const result = recommendRecipes(input({
    inventory: [item(1)],
    recipes: [{ recipe_id: 1, ingredients: [
      { ingredient_id: 1, is_optional: false },
      { ingredient_id: null, recipe_name: "코코아가루", is_unmatched_seasoning: null, is_optional: false },
      { ingredient_id: null, recipe_name: "맛술", is_unmatched_seasoning: true, is_optional: false },
    ] }],
  }), TODAY);
  assert.equal(result.recipes[0].coverage, 0.5);
  assert.deepEqual(result.recipes[0].missing_unmatched_names, ["코코아가루"]);
});

test("실제 섭산삼 재료에서 꿀과 찹쌀가루가 있으면 더덕을 부족으로 보여 준다", () => {
  const dataDir = path.join(srcDir, "../../supabase/seed-data");
  const recipes = JSON.parse(fs.readFileSync(path.join(dataDir, "all-recipe-ingredients.json"), "utf8"));
  const seopsansam = recipes.find((row) => String(row.source_id) === "992");
  const mapping = fs.readFileSync(path.join(dataDir, "recipe-ingredient-map.csv"), "utf8");
  const seasonings = fs.readFileSync(path.join(dataDir, "recipe-ingredient-unmatched-seasonings.csv"), "utf8");
  assert.match(mapping, /^젖은 찹쌀가루,찹쌀가루$/m);
  assert.match(mapping, /^다진 생강,생강$/m);
  assert.match(mapping, /^황파프리카,파프리카$/m);
  assert.match(seasonings, /^맛술,true$/m);
  assert.match(seasonings, /^가루녹차,true$/m);
  assert.match(seasonings, /^현미유,true$/m);
  assert.doesNotMatch(seasonings, /^무가당 코코아가루,true$/m);
  const ids = { "젖은 찹쌀가루": 2, 설탕: 40, 꿀: 1, 소금: 41, 튀김기름: 42 };
  const ingredients = seopsansam.ingredients.map((row) => ({
    ingredient_id: ids[row.ingredient_name] ?? null,
    recipe_name: row.ingredient_name,
    is_optional: row.is_optional,
    is_unmatched_seasoning: row.ingredient_name === "가루녹차",
  }));
  const result = recommendRecipes(input({
    inventory: [item(1), item(2)],
    basic_seasoning_ids: [40, 41, 42, 43],
    staple_ids: [40, 41, 42],
    recipes: [{ recipe_id: 992, ingredients }],
  }), TODAY);
  assert.equal(result.recipes.length, 1);
  assert.equal(result.recipes[0].coverage, 0.5);
  assert.ok(result.recipes[0].missing_unmatched_names.includes("더덕"));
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
    missing_ingredient_ids: [12], missing_unmatched_names: [], uses_expiring_ids: [5],
    reason: "임박 재료 1개 활용 · 부족 재료 1개(대파)",
  }] });
});

test("미연결 재료의 이름이 비면 레시피를 빼지 않고 원문을 부족한 재료로 보여 준다", () => {
  const result = recommendRecipes(input({
    inventory: [item(1)],
    recipes: [{ recipe_id: 1, ingredients: [
      { ingredient_id: 1, is_optional: false },
      { ingredient_id: null, recipe_name: null, raw_text: "더덕 20g", is_optional: false },
    ] }],
  }), TODAY);
  assert.equal(result.recipes[0].coverage, 0.5);
  assert.deepEqual(result.recipes[0].missing_unmatched_names, ["더덕 20g"]);
});

test("견과류와 캔참치는 못 먹는 재료로 거를 수 있게 시드에서 사전에 연결돼 있다", () => {
  const seed = fs.readFileSync(path.join(srcDir, "../../supabase/seed.sql"), "utf8");
  for (const [raw, name] of [
    ["피스타치오(20g)", "견과류"], ["헤이즐넛(20g)", "견과류"], ["마카다미아 5g", "견과류"], ["피칸 25g", "견과류"],
    ["캔참치 20g", "참치"], ["캔참치 5g", "참치"], ["통조림 참치(50g)", "참치"], ["ghen 10g(1알)", "호두"],
  ]) {
    const rows = seed.split("\n").filter((line) => line.includes(`, '${raw}', `));
    assert.ok(rows.length > 0, raw);
    for (const row of rows) assert.ok(row.includes(`from public.ingredients where name = '${name}' and owner_id is null)`), row);
  }
});
