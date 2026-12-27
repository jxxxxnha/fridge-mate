import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

const json = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8"));
const model = json("../src/lib/shopping-model.json");
const cases = json("shopping-cases.json");
const load = createLoader({ "@/lib/shopping-model.json": { default: model } });
const { addedRecipeIds, hasShoppingInput, recommendShopping } = load("lib/shopping-recommendation");
const { recommendRecipes } = load("lib/recipe-recommendation");
const today = "2026-12-27";
const ingredients = model.names.map((name, i) => ({
  id: 3000 - i * 3, name, owner_id: null, category: "vegetable",
})).reverse();
const id = (name) => ingredients.find((item) => item.name === name).id;
const stock = (ingredient_id, expires_at = null) => ({ ingredient_id, quantity: 1, unit: "개", expires_at });
const inputFor = (names) => ({
  inventory: names.map((name) => stock(id(name))),
  ingredient_names: Object.fromEntries(ingredients.map(({ id, name }) => [id, name])),
  basic_seasoning_ids: [], staple_ids: [], excluded_ids: [], water_ingredient_id: 1, recipes: [],
});

test("DB 번호와 사전 순서가 달라도 Python에서 뽑은 상위 5개와 순서가 같다", () => {
  assert.ok(cases.length >= 6);
  for (const { items, expected } of cases) {
    const result = recommendShopping(inputFor(items), ingredients, today);
    assert.deepEqual(result.map((row) => row.name), expected);
    assert.equal(result.length, 5);
  }
});

test("float32에서 5위와 6위가 동점이 되던 입력도 Python과 웹의 순서가 같다", () => {
  const items = ["고구마", "고추", "방울토마토", "연어", "우유", "치커리"];
  const example = cases.find((row) => row.items.join() === items.join());
  assert.ok(example);
  assert.equal(example.expected[4], "사과");
  assert.deepEqual(recommendShopping(inputFor(items), ingredients, today).map((row) => row.name), example.expected);
});

test("점수가 같으면 DB 번호와 무관하게 모델의 재료 순서를 따른다", () => {
  const zeros = Buffer.alloc(model.names.length ** 2 * 4).toString("base64");
  const bias = model.names.map(() => 0);
  const tied = { names: model.names, penalty: bias, ease: zeros, nets: [[{ weights: zeros, bias }]] };
  const { recommendShopping: rank } = createLoader({
    "@/lib/shopping-model.json": { default: tied },
  })("lib/shopping-recommendation");
  const result = rank(inputFor([model.names.at(-1)]), ingredients, today);
  assert.deepEqual(result.map((row) => row.name), model.names.slice(0, 5));
});

test("빈 냉장고, 기한이 지난 재료, 미등록 재료와 사용자 동명 재료만 있으면 추천하지 않는다", () => {
  const custom = { id: 7, name: "두부", owner_id: "user", category: "other" };
  for (const inventory of [[], [stock(7)], [stock(8)], [stock(id("두부"), "2026-12-26")]]) {
    assert.deepEqual(recommendShopping({ ...inputFor([]), inventory }, [...ingredients, custom], today), []);
  }
});

test("목록에 사용 가능한 공식 재료가 있을 때만 레시피 조회가 필요하다", () => {
  const tofu = { name: "두부", owner_id: null, category: "other", is_basic_seasoning: false, is_always_available: false };
  const row = (props = {}, expiry = null) => ({ ...stock(id("두부"), expiry), ingredients: { ...tofu, ...props } });
  const unavailable = [
    row({ name: "사전 밖 재료" }), row({ owner_id: "me" }), row({ category: "sauce" }),
    row({ is_basic_seasoning: true }), row({ is_always_available: true }), row({}, "2026-12-26"),
  ];
  assert.equal(hasShoppingInput([], today), false);
  assert.equal(hasShoppingInput(unavailable, today), false);
  assert.equal(hasShoppingInput([...unavailable, row({}, today)], today), true);
  assert.equal(hasShoppingInput([row()], today), true);
});

test("보유·기한 지남·못 먹는 재료와 현재 사전에서 양념이 된 후보를 빼고 5개를 채운다", () => {
  const { items, expected } = cases[0];
  const input = inputFor(items);
  input.inventory.push(stock(id(items[0])), stock(id(expected[0]), "2026-12-26"));
  input.excluded_ids = [id(expected[1])];
  input.basic_seasoning_ids = [id(expected[2])];
  input.recipe_seasoning_ids = [id(expected[3])];
  const dictionary = ingredients.map((item) => item.name === expected[4] ? { ...item, category: "sauce" } : item);
  const result = recommendShopping(input, dictionary, today);
  assert.equal(result.length, 5);
  assert.ok(result.every(({ name }) => ![...items, ...expected].includes(name)));
  assert.deepEqual(recommendShopping(input, dictionary.filter((item) => items.includes(item.name)), today), []);
});

test("하나씩 추가한 뒤 레시피 탭에 새로 들어오는 수와 같고 기존 결과를 바꾸지 않는다", () => {
  const { items, expected } = cases[0];
  const input = inputFor(items);
  const [a, b, c] = expected;
  input.excluded_ids = [id("사과")];
  input.recipes = [
    [items[0], items[1], a], [items[0], a, c], [items[1], a, b],
    [a, b, "사과"], [a, b, "감자"], [items[0], b, "감자"],
  ].map((names, recipe_id) => ({
    recipe_id, ingredients: names.map((name) => ({ ingredient_id: id(name), is_optional: false })),
  }));
  const before = recommendRecipes(input, today);
  const result = recommendShopping(input, ingredients, today);
  assert.deepEqual(result.map((row) => row.added_recipes), [2, 2, 1, 0, 0]);
  for (const { ingredient_id, added_recipes } of result) {
    const inventory = [...input.inventory, stock(ingredient_id)];
    const after = recommendRecipes({ ...input, inventory }, today);
    assert.equal(after.recipes.length - before.recipes.length, added_recipes);
    // 02-6에 보여 주는 레시피는 개수와 순서가 레시피 탭과 같다
    const known = new Set(before.recipes.map(({ recipe_id }) => recipe_id));
    assert.deepEqual(
      addedRecipeIds(input, ingredient_id, today),
      after.recipes.map(({ recipe_id }) => recipe_id).filter((recipe_id) => !known.has(recipe_id)),
    );
  }
  assert.deepEqual(recommendRecipes(input, today), before);
});

test("장보기 목록에 담은 재료를 빼고 다음 순위로 5개를 채운다", () => {
  const { items, expected } = cases[0];
  const result = recommendShopping(inputFor(items), ingredients, today, [id(expected[0]), id(expected[2])]);
  assert.equal(result.length, 5);
  assert.deepEqual(result.slice(0, 3).map(({ name }) => name), [expected[1], expected[3], expected[4]]);
});

test("학습 파일에 양념·소스·항상 있는 재료가 없다", () => {
  const csv = readFileSync(new URL("../../supabase/seed-data/ingredients.csv", import.meta.url), "utf8");
  const allowed = new Set(csv.trim().split(/\r?\n/).slice(1).map((row) => row.split(","))
    .filter((cells) => cells[1] !== "sauce" && cells.at(-2) === "false" && cells.at(-1) === "false")
    .map((cells) => cells[0]));
  for (const name of ["우스터소스", "쌈장", "두반장", "육수", "버섯마늘소금"]) allowed.delete(name);
  assert.deepEqual(model.names.filter((name) => !allowed.has(name)), []);
});
