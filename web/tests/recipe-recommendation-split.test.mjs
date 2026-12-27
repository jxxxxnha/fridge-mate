import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 추천 계산을 "냉장고와 비교"와 "절반 이상 조건"으로 나눴다 (#300). 나누기 전과 후의 추천 결과가 같은지 본다.
// 점수 계산식을 일부러 바꿀 때는 아래 옛 함수와 비교하는 시험을 지우고, 그 PR에 이유를 적는다.
const load = createLoader();
const { groupRecipes, recommendRecipes } = load("lib/recipe-recommendation");
const { getExpiryStatus } = load("lib/expiry");
const TODAY = "2026-12-12";

/** 나누기 전(develop fc37f58)의 recommendRecipes()를 그대로 옮긴 것. 이름이 없는 재료의 경고만 뺐다 */
function recommendBeforeSplit(input, today) {
  if (input.inventory.length === 0) return { recipes: [] };
  const scoreSeasonings = new Set([...input.basic_seasoning_ids, ...(input.recipe_seasoning_ids ?? [])]);
  const staples = new Set(input.staple_ids);
  const excluded = new Set(input.excluded_ids);
  const available = new Set();
  const expiring = new Set();
  for (const item of input.inventory) {
    const status = getExpiryStatus(item.expires_at, today);
    if (status === "expired") continue;
    available.add(item.ingredient_id);
    if (status === "expiring") expiring.add(item.ingredient_id);
  }
  const recipes = [];
  for (const recipe of input.recipes) {
    const linkedIds = recipe.ingredients.map((ingredient) => ingredient.ingredient_id).filter((id) => id !== null);
    if (linkedIds.some((id) => excluded.has(id))) continue;
    const counted = recipe.ingredients.filter((ingredient) =>
      ingredient.ingredient_id === null && !ingredient.is_optional && ingredient.is_unmatched_seasoning !== true);
    const unmatched = [...new Set(counted.map((ingredient) => ingredient.recipe_name?.trim() || ingredient.raw_text?.trim()))];
    if (unmatched.some((name) => !name)) continue;
    const required = [...new Set(recipe.ingredients
      .filter((ingredient) => !ingredient.is_optional && ingredient.ingredient_id !== null)
      .map((ingredient) => ingredient.ingredient_id))];
    const core = required.filter((id) => !scoreSeasonings.has(id));
    if (core.length + unmatched.length === 0) continue;
    const owned = core.filter((id) => available.has(id));
    const coverage = owned.length / (core.length + unmatched.length);
    if (coverage < 0.5) continue;
    const missingCore = core.filter((id) => !available.has(id));
    const missingSeasonings = required.filter((id) =>
      scoreSeasonings.has(id) && id !== input.water_ingredient_id && !staples.has(id) && !available.has(id));
    const missing_ingredient_ids = [...missingCore, ...missingSeasonings];
    const uses_expiring_ids = owned.filter((id) => expiring.has(id));
    const missingCount = missingCore.length + unmatched.length;
    const missingPenalty = 0.1 * missingCount / (missingCount + 1);
    const score = coverage * 0.6 + (uses_expiring_ids.length > 0 ? 0.3 : 0) - missingPenalty;
    if (missing_ingredient_ids.some((id) => !input.ingredient_names[id])) continue;
    const missingNames = [...missingCore.map((id) => input.ingredient_names[id]), ...unmatched];
    const names = missingNames.length > 0 ? `(${missingNames.join(", ")})` : "";
    recipes.push({
      recipe_id: recipe.recipe_id,
      score: Math.round(score * 100) / 100,
      coverage: Math.round(coverage * 100) / 100,
      missing_ingredient_ids,
      missing_unmatched_names: unmatched,
      uses_expiring_ids,
      reason: `임박 재료 ${uses_expiring_ids.length}개 활용 · 부족 재료 ${missingCount}개${names}`,
    });
  }
  const countCoreMissing = (recipe) => recipe.missing_ingredient_ids.filter((id) => !scoreSeasonings.has(id)).length
    + recipe.missing_unmatched_names.length;
  recipes.sort((a, b) => b.score - a.score || countCoreMissing(a) - countCoreMissing(b) || a.recipe_id - b.recipe_id);
  return { recipes };
}

// 씨앗이 같으면 늘 같은 값이 나오는 난수 (mulberry32). 실패하면 같은 번호로 다시 볼 수 있다
function seededRandom(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

const SEASONINGS = [31, 32, 33, 34, 35];
const RECIPE_SEASONINGS = [36, 37];
const WATER = 35;

function randomInput(seed) {
  const random = seededRandom(seed);
  const int = (max) => Math.floor(random() * max);
  const pick = (ids, chance) => ids.filter(() => random() < chance);
  const allIds = Array.from({ length: 40 }, (_, index) => index + 1);
  // 지남, 오늘까지, 임박, 넉넉함, 소비기한 미등록
  const expiries = ["2026-12-11", "2026-12-12", "2026-12-15", "2026-12-16", "2027-01-30", null];
  return {
    inventory: pick(allIds, random()).map((ingredient_id) => ({
      ingredient_id, quantity: 1, unit: "개", expires_at: expiries[int(expiries.length)],
    })),
    basic_seasoning_ids: SEASONINGS,
    recipe_seasoning_ids: RECIPE_SEASONINGS,
    staple_ids: pick(SEASONINGS, 0.5),
    excluded_ids: pick(allIds, 0.03),
    water_ingredient_id: WATER,
    recipes: Array.from({ length: 80 }, (_, index) => ({
      recipe_id: 80 - index,
      ingredients: Array.from({ length: int(10) }, () => ({
        ingredient_id: random() < 0.1 ? null : allIds[int(allIds.length)],
        is_optional: random() < 0.15,
        // 미연결 재료: 이름이 같은 줄, 이름이 비어 원문을 쓰는 줄, 둘 다 빈 줄, 계산에서 빼는 양념이 섞인다
        recipe_name: random() < 0.8 ? `미연결${int(5)}` : null,
        raw_text: random() < 0.9 ? `원문${int(5)} 10g` : "",
        is_unmatched_seasoning: random() < 0.3 ? true : null,
      })).map((row) => (
        // 이 표시는 미연결 재료에만 있다 (DB가 막는다). 직접 추가한 재료와 이어진 경우는 나눈 뒤에 생겨서 여기서 비교하지 않는다 (#303)
        row.ingredient_id === null ? row : { ...row, is_unmatched_seasoning: null })),
    })),
    // 이름이 빠진 재료가 가끔 있다
    ingredient_names: Object.fromEntries(pick(allIds, 0.98).map((id) => [id, `재료${id}`])),
  };
}

test("계산을 나누기 전과 후의 추천 결과가 같다", (t) => {
  t.mock.method(console, "warn", () => {});
  let recommended = 0;
  for (let seed = 1; seed <= 300; seed += 1) {
    const input = randomInput(seed);
    const before = recommendBeforeSplit(input, TODAY);
    assert.deepEqual(recommendRecipes(input, TODAY), before, `씨앗 ${seed}`);
    assert.deepEqual(groupRecipes(input, TODAY).recommended, before.recipes, `씨앗 ${seed}의 첫 묶음`);
    recommended += before.recipes.length;
  }
  // 빈 결과끼리 비교하고 지나가지 않았는지 본다
  assert.ok(recommended > 1000);
});

const item = (ingredient_id, expires_at = null) => ({ ingredient_id, quantity: 1, unit: "개", expires_at });
const recipe = (recipe_id, ids, optional = []) => ({
  recipe_id,
  ingredients: ids.map((ingredient_id) => ({ ingredient_id, is_optional: optional.includes(ingredient_id) })),
});
const input = (overrides) => ({
  inventory: [item(1)], basic_seasoning_ids: [40, 41, 43], staple_ids: [], excluded_ids: [], water_ingredient_id: 43,
  ingredient_names: Object.fromEntries(Array.from({ length: 50 }, (_, index) => [index + 1, `재료${index + 1}`])),
  ...overrides,
});
const ids = (recipes) => recipes.map((item) => item.recipe_id);

test("절반 미만 보유 레시피는 부족한 재료가 적은 순서로 따로 모은다", () => {
  const grouped = groupRecipes(input({
    recipes: [
      recipe(1, [1, 2, 3, 4, 5]),
      recipe(2, [1, 2, 3, 40, 41]), // 부족한 필수 재료는 3번과 같고 양념이 더 부족하다
      recipe(3, [1, 2, 3, 43]),
      recipe(4, [1, 2]), // 딱 절반이라 추천이다
      recipe(5, [2, 3]), // 가진 재료가 하나도 없어도 들어간다
    ],
  }), TODAY);
  assert.deepEqual(ids(grouped.recommended), [4]);
  assert.deepEqual(ids(grouped.needs_more), [3, 5, 2, 1]);
  assert.deepEqual(grouped.needs_more[0].missing_ingredient_ids, [2, 3]);
});

test("제외 재료가 든 레시피는 두 묶음 모두에서 뺀다", () => {
  const grouped = groupRecipes(input({
    excluded_ids: [9],
    recipes: [recipe(1, [1, 9]), recipe(2, [1, 2, 3, 9]), recipe(3, [1, 9], [9]), recipe(4, [1, 2, 3, 9], [9]), recipe(5, [1])],
  }), TODAY);
  assert.deepEqual(ids(grouped.recommended), [5]);
  assert.deepEqual(grouped.needs_more, []);
});

test("소비기한이 지난 재료는 보유로 세지 않고 부족한 재료로 보여 준다", () => {
  const grouped = groupRecipes(input({
    inventory: [item(1, "2026-12-11")],
    recipes: [recipe(1, [1]), recipe(2, [1, 2]), recipe(3, [40, 43])],
  }), TODAY);
  assert.deepEqual(grouped.recommended, []);
  assert.deepEqual(ids(grouped.needs_more), [1, 2]);
  assert.deepEqual(grouped.needs_more[0].missing_ingredient_ids, [1]);
});

test("사전에 연결되지 않은 재료도 부족한 재료로 세어 두 묶음을 나눈다", () => {
  const unmatched = (recipe_name) => ({ ingredient_id: null, recipe_name, is_optional: false });
  const withUnmatched = (recipe_id, linked, names) =>
    ({ recipe_id, ingredients: [...recipe(recipe_id, linked).ingredients, ...names.map(unmatched)] });
  const grouped = groupRecipes(input({
    recipes: [
      withUnmatched(1, [1], ["더덕", "인삼", "참외"]),
      withUnmatched(2, [1], ["더덕", "인삼"]), // 연결된 재료는 다 있지만 절반이 안 된다
      withUnmatched(3, [1], ["더덕"]), // 딱 절반이라 추천이다
    ],
  }), TODAY);
  assert.deepEqual(ids(grouped.recommended), [3]);
  assert.deepEqual(ids(grouped.needs_more), [2, 1]);
  assert.deepEqual(grouped.needs_more[0].missing_unmatched_names, ["더덕", "인삼"]);
});
