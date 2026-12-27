import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 점수식과 순위가 설계 문서 6-5와 같은지, 문서의 식만 짧게 옮긴 기준 계산과 견준다.
// 점수식을 일부러 바꿀 때는 expectedOrder()도 문서에 맞게 고친다.
const load = createLoader();
const { groupRecipes, recommendRecipes } = load("lib/recipe-recommendation");
const { getExpiryStatus } = load("lib/expiry");
const TODAY = "2026-12-12";

/** 문서의 식으로 구한 [레시피 번호, 순위] 목록 */
function expectedOrder(input) {
  const seasonings = new Set([...input.basic_seasoning_ids, ...input.recipe_seasoning_ids]);
  const usable = input.inventory.filter(({ expires_at }) => getExpiryStatus(expires_at, TODAY) !== "expired");
  const have = new Set(usable.map((row) => row.ingredient_id));
  const soon = new Set(usable.filter(({ expires_at }) => getExpiryStatus(expires_at, TODAY) === "expiring").map((row) => row.ingredient_id));
  const penalty = (count) => 0.1 * count / (count + 1);
  const rows = [];
  for (const { recipe_id, ingredients } of input.recipes) {
    if (ingredients.some((row) => input.excluded_ids.includes(row.ingredient_id))) continue;
    const counted = ingredients.filter((row) => !row.is_optional && !row.is_unmatched_seasoning && !seasonings.has(row.ingredient_id));
    const keys = (role) => [...new Set(counted.filter((row) => (row.ingredient_role === "support") === (role === "support"))
      .map((row) => row.ingredient_id ?? row.recipe_name))];
    const core = keys("core");
    const support = keys("support").filter((key) => !core.includes(key));
    if (core.length === 0) continue;
    const m = core.filter((key) => !have.has(key)).length;
    const n = support.filter((key) => !have.has(key)).length;
    const F = (core.length - m) / core.length;
    const S = support.length > 0 ? 1 - n / support.length : 1;
    if (m > 1 || F < 0.5) continue;
    const Ef = core.some((key) => soon.has(key)) ? 1 : 0;
    const Es = support.some((key) => soon.has(key)) ? 1 : 0;
    const score = m === 0 ? 0.6 * S + 0.3 * Ef + 0.1 * Es - penalty(n)
      : 0.55 * F + 0.05 * S + 0.3 * Math.max(Ef, Es) - penalty(m);
    rows.push({ recipe_id, n, score: Math.round(score * 1e9) / 1e9, tier: m === 0 ? 1 : n <= 3 ? 2 : 3 });
  }
  rows.sort((a, b) => a.tier - b.tier
    || (a.tier === 3 ? a.n - b.n || b.score - a.score : b.score - a.score || a.n - b.n)
    || a.recipe_id - b.recipe_id);
  return rows.map(({ recipe_id, tier, score }) => [recipe_id, tier, Math.round(score * 100) / 100]);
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
        ingredient_role: random() < 0.6 ? "support" : random() < 0.9 ? "core" : null,
        // 미연결 재료: 이름이 같은 줄과 계산에서 빼는 양념이 섞인다
        recipe_name: `미연결${int(5)}`,
        is_unmatched_seasoning: random() < 0.3 ? true : null,
      })).map((row) => (
        // 이 표시는 미연결 재료에만 있다 (DB가 막는다). 직접 추가한 재료와 이어진 경우는 나눈 뒤에 생겨서 여기서 비교하지 않는다 (#303)
        row.ingredient_id === null ? row : { ...row, is_unmatched_seasoning: null })),
    })),
    ingredient_names: Object.fromEntries(allIds.map((id) => [id, `재료${id}`])),
  };
}

test("추천 순위와 점수가 설계 문서의 식과 같다", () => {
  const tiers = { 1: 0, 2: 0, 3: 0 };
  for (let seed = 1; seed <= 300; seed += 1) {
    const input = randomInput(seed);
    const { recommended } = groupRecipes(input, TODAY);
    const expected = input.inventory.length === 0 ? [] : expectedOrder(input);
    assert.deepEqual(recommended.map(({ recipe_id, tier, score }) => [recipe_id, tier, score]), expected, `씨앗 ${seed}`);
    assert.deepEqual(recommendRecipes(input, TODAY).recipes, recommended, `씨앗 ${seed}의 추천`);
    for (const { tier } of recommended) tiers[tier] += 1;
  }
  // 빈 결과끼리 비교하고 지나가지 않았는지, 세 순위가 모두 나왔는지 본다
  assert.ok(Object.values(tiers).every((count) => count > 50), JSON.stringify(tiers));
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

test("추천 조건을 통과하지 못한 레시피는 부족한 재료가 적은 순서로 따로 모은다", () => {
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
