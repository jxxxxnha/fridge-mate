import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// recipes-path.ts는 uuid를 "./"로 부른다
const load = createLoader({ "./uuid": createLoader()("lib/uuid") });
const { matchRecipes, recipeSearchQuery, MAX_QUERY_LENGTH } = load("lib/recipe-search");
const { recipesPath } = load("lib/recipes-path");
const { searchIngredients } = load("components/ingredient/search-ingredients");

const ingredients = [
  { id: 1, name: "달걀" },
  { id: 2, name: "새우" },
  { id: 3, name: "돼지고기" },
  { id: 4, name: "고추장" },
];
const aliases = [{ ingredient_id: 1, alias: "계란" }];
const recipe = (id, title, ...rows) => ({
  id,
  title,
  ingredients: rows.map(([raw_text, ingredient_id = null]) => ({ raw_text, ingredient_id })),
});
const recipes = [
  recipe(1, "양배추롤", ["양배추(100g)"]),
  recipe(2, "오므라이스", ["달걀 2개", 1]),
  recipe(3, "더덕구이", ["더덕 45g"], ["소스 : 고추장 15g", 4]),
  recipe(4, "산채비빔밥", ["더덕(½개)"]),
  recipe(5, "BLT 샌드위치", ["재료 돼지등심(100g)", 3], ["소스 레몬즙(5g)"], ["육수 100ml"]),
];
const find = (query) => [...matchRecipes(query, { recipes, ingredients, aliases })];

test("이름으로 찾은 것과 재료로만 찾은 것을 구분한다", () => {
  assert.deepEqual(find("양배추롤"), [[1, true]]);
  assert.deepEqual(find("더덕"), [[3, true], [4, false]]);
});

test("별명과 사전 이름으로 그 재료가 든 레시피를 찾는다", () => {
  assert.deepEqual(find("계란"), [[2, false]]);
  assert.deepEqual(find("달걀"), [[2, false]]);
});

test("사전에 연결된 재료도 원문에 쓰인 이름으로 찾는다", () => {
  assert.deepEqual(find("등심"), [[5, false]]);
  assert.deepEqual(find("레몬즙"), [[5, false]]);
  assert.deepEqual(find("육수"), [[5, false]]); // 뒤에 재료가 없으면 묶음 이름이 아니라 재료다
});

test("띄어쓰기와 영문 대소문자를 무시한다", () => {
  assert.deepEqual(find(" 양배추 롤 "), [[1, true]]);
  assert.deepEqual(find("blt샌드"), [[5, true]]);
});

test("%와 _는 보통 글자이고, 원문의 양과 묶음 이름으로는 찾지 않는다", () => {
  for (const query of ["%", "_", "\\", "(", ")", ",", "g", "10", "½", "개", "소스", "재료", "", "  "]) assert.deepEqual(find(query), [], query);
  const percent = [recipe(9, "카카오 70% 케이크")];
  assert.deepEqual([...matchRecipes("%", { recipes: percent, ingredients, aliases })], [[9, true]]);
});

test("재료를 20개 넘게 찾아도 레시피가 빠지지 않는다", () => {
  const many = Array.from({ length: 30 }, (_, index) => ({ id: index + 1, name: `버섯${index + 1}` }));
  const last = [recipe(1, "볶음", ["말린 것", 30])];
  assert.equal(searchIngredients("버섯", many, []).length, 20); // 재료 고르는 칸은 그대로 20개다
  assert.deepEqual([...matchRecipes("버섯", { recipes: last, ingredients: many, aliases: [] })], [[1, false]]);
});

test("주소의 검색어를 읽는다", () => {
  assert.equal(recipeSearchQuery(" 두부 조림 "), "두부 조림");
  assert.equal(recipeSearchQuery(["두부", "양파"]), "두부");
  for (const empty of [undefined, null, "", "   ", []]) assert.equal(recipeSearchQuery(empty), undefined);
  assert.equal(recipeSearchQuery("가".repeat(60)).length, MAX_QUERY_LENGTH);
  // 두 칸을 쓰는 글자가 반으로 갈라지지 않는다
  assert.equal([...recipeSearchQuery("🍳".repeat(60))].length, MAX_QUERY_LENGTH);
});

test("검색 주소는 q만 쓰고 특수 글자도 그대로 돌아온다", () => {
  assert.equal(recipesPath({ query: "두부", ingredientIds: [1], from: "ingredient" }), `/recipes?q=${encodeURIComponent("두부")}`);
  for (const query of ["1+1 & 50%_?#=", "두부 조림"]) {
    assert.equal(new URL(recipesPath({ query }), "http://a.invalid").searchParams.get("q"), query);
  }
  assert.equal(recipesPath({ query: "" }), "/recipes");
});
