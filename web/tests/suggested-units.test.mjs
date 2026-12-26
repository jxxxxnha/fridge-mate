// 재료마다 먼저 보이는 단위와 통·포기 환산 (#302). 실제 사전과 환산표를 읽어 확인한다.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

const load = createLoader();
const { initialUnit, suggestedUnits } = load("lib/suggested-units");
const { compareAmounts, roughWeight, UNITS } = load("lib/units");
const { changeQuantityUnit, convertQuantityText, buildInventoryUpdate } = load("lib/inventory-edit");
const { buildInventoryDraft } = load("lib/manual-entry");
const { blankDraft, packagePreview, selectIngredient } = load("lib/review-draft");

const readCsv = (name) => {
  const [head, ...rows] = fs
    .readFileSync(new URL(`../../supabase/seed-data/${name}`, import.meta.url), "utf8")
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split(","));
  return rows.map((row) => Object.fromEntries(head.map((key, index) => [key, row[index]])));
};
const dictionary = new Map(readCsv("ingredients.csv").map((row) => [row.name, row]));
const conversions = readCsv("unit_conversions.csv").map((row) => ({ ...row, amount: Number(row.amount) }));
const weightsOf = (name) => conversions.filter((row) => row.ingredient_name === name);
const unitsOf = (name, current = null) =>
  suggestedUnits(dictionary.get(name).default_unit, weightsOf(name).map((row) => row.unit), current);
const firstOf = (name) =>
  initialUnit(dictionary.get(name).default_unit, weightsOf(name).map((row) => row.unit));

test("재료에 맞는 단위와 g을 먼저 보여 준다", () => {
  assert.deepEqual(unitsOf("양배추"), ["통", "g"]);
  assert.deepEqual(unitsOf("배추"), ["포기", "g"]);
  assert.deepEqual(unitsOf("대파"), ["대", "단", "g"]);
  assert.deepEqual(unitsOf("두부"), ["모", "g"]);
  assert.deepEqual(unitsOf("당근"), ["개", "g"]);
  assert.deepEqual(unitsOf("또띠아"), ["개", "g"]);
  assert.deepEqual(unitsOf("돼지고기"), ["g", "kg"]);
  assert.deepEqual(unitsOf("우유"), ["ml", "L"]);
});

test("이미 저장된 단위는 흔한 단위가 아니어도 보여 준다", () => {
  assert.deepEqual(unitsOf("양배추", "개"), ["개", "통", "g"]);
  assert.deepEqual(unitsOf("우유", "팩"), ["팩", "ml", "L"]);
  assert.deepEqual(unitsOf("양배추", "판"), ["통", "g"]);
});

test("처음 고르는 단위는 먼저 보이는 단위 안에 있다", () => {
  assert.equal(firstOf("양배추"), "통");
  assert.equal(firstOf("배추"), "포기");
  assert.equal(firstOf("대파"), "대");
  assert.equal(firstOf("당근"), "개");
  assert.equal(firstOf("두부"), "g");
  for (const name of dictionary.keys()) {
    assert.ok(unitsOf(name).includes(firstOf(name)), name);
    // [기타]까지 네 칸이라 375px에서 한 줄에 들어간다
    assert.ok(unitsOf(name).length <= 3, name);
    assert.ok(unitsOf(name).every((unit) => UNITS.includes(unit)), name);
  }
});

test("기본 단위가 개인 재료 13개에 1개 무게가 있다", () => {
  for (const name of ["꽈리고추", "단호박", "대추", "라면", "망고", "배추", "비트", "양배추", "옥수수", "조기", "콜리플라워", "파인애플", "피망"]) {
    assert.ok(weightsOf(name).some((row) => row.unit === "개" && row.amount > 0), name);
  }
});

test("통과 포기만 g으로 바꾼 어림값을 보여 준다", () => {
  const cabbage = weightsOf("양배추");
  assert.equal(roughWeight(1, "통", cabbage), "약 2,500g");
  assert.equal(roughWeight(0.5, "통", cabbage), "약 1,250g");
  assert.equal(roughWeight(0.001, "통", cabbage), "약 2.5g");
  assert.equal(roughWeight(1, "포기", weightsOf("배추")), "약 2,500g");
  assert.equal(roughWeight(1, "개", cabbage), null);
  assert.equal(roughWeight(1, "통", weightsOf("당근")), null);
  assert.equal(roughWeight(0, "통", cabbage), null);
  assert.equal(roughWeight(Number("한 통"), "통", cabbage), null);
  assert.equal(roughWeight(0.000001, "통", cabbage), null);
  assert.equal(roughWeight(1, null, cabbage), null);
});

test("상세에서 단위를 바꾸면 양이 그대로가 되게 수량을 바꾼다", () => {
  const cabbage = weightsOf("양배추");
  assert.equal(convertQuantityText("1", "통", "g", cabbage), "2500");
  assert.equal(convertQuantityText("0.5", "통", "kg", cabbage), "1.25");
  assert.equal(convertQuantityText("250", "g", "통", cabbage), "0.1");
  assert.equal(convertQuantityText("1", "개", "통", cabbage), "1");
  assert.equal(convertQuantityText("2000", "g", "kg"), "2");
  // 환산값이 없으면 숫자를 그대로 둔다
  assert.equal(convertQuantityText("2", "팩", "g", cabbage), "2");
  assert.equal(convertQuantityText("1", "통", "g", weightsOf("당근")), "1");
  assert.equal(convertQuantityText("", "통", "g", cabbage), "");
});

test("상세에서 단위를 여러 번 바꿔도 화면에 보인 양이 이어진다", () => {
  const cabbage = weightsOf("양배추");
  const press = (quantity, unit, ...units) => {
    let state = { quantity, typed: { quantity, unit } };
    return units.map((next) => (state = changeQuantityUnit(state.quantity, state.typed, next, cabbage)).quantity);
  };
  assert.deepEqual(press("1", "통", "g", "통", "g"), ["2500", "1", "2500"]);
  // 반올림한 값에서 다시 계산하지 않는다
  assert.deepEqual(press("333", "g", "통", "g"), ["0.1332", "333"]);
  assert.deepEqual(press("1", "통", "팩", "g"), ["1", "2500"]);
  // 환산되지 않는 단위로 바꾸면 보이던 숫자를 두고, 돌아오면 처음 양이 된다
  assert.deepEqual(press("2000", "g", "kg", "팩", "g"), ["2", "2", "2000"]);
  assert.deepEqual(press("2500", "g", "통", "L"), ["1", "1"]);
  // 환산값이 없는 단위로 저장된 재료
  assert.deepEqual(press("2", "팩", "통", "g"), ["2", "5000"]);
  assert.deepEqual(press("3", "봉", "kg", "g"), ["3", "3000"]);
});

test("통 단위를 그대로 저장한다", () => {
  const shelfLife = { shelf_life_fridge_days: 7, shelf_life_freezer_days: 300, shelf_life_room_days: null };
  const saved = buildInventoryDraft(
    { quantity: "0.5", unit: "통", storageType: "fridge", purchasedAt: "2026-12-26", expiresAt: "" },
    shelfLife,
    "2026-12-26",
  );
  assert.equal(saved.ok, true);
  assert.deepEqual([saved.draft.quantity, saved.draft.unit], [0.5, "통"]);
  const current = {
    storage_type: "fridge", purchased_at: null, created_at: "2026-12-26T00:00:00Z", expires_at: null, expires_source: null,
  };
  const edited = buildInventoryUpdate(
    current, { quantity: "0.94", unit: "통", storageType: "fridge", expiresAt: null }, shelfLife,
  );
  assert.deepEqual([edited.update.quantity, edited.update.unit], [0.94, "통"]);
});

test("통이나 개로 가진 양배추를 g 레시피와 비교한다", () => {
  const rows = weightsOf("양배추").map((row) => ({ ...row, ingredient_id: 1 }));
  const recipe = { ingredientId: 1, quantity: 150, unit: "g" };
  for (const unit of ["통", "개"]) {
    assert.equal(compareAmounts(recipe, { ingredientId: 1, quantity: 1, unit }, rows), "sufficient");
    assert.equal(compareAmounts(recipe, { ingredientId: 1, quantity: 0.05, unit }, rows), "insufficient");
  }
});

const reviewIngredient = (name, id) => ({
  id,
  name,
  default_unit: dictionary.get(name).default_unit,
  storage_type: "fridge",
  shelf_life_fridge_days: 7,
  shelf_life_freezer_days: null,
  shelf_life_room_days: null,
  ingredient_unit_conversions: weightsOf(name),
});

test("확인 화면에서 재료를 고르면 맞는 단위를 채우고, AI가 읽은 단위는 둔다", () => {
  const added = selectIngredient(blankDraft(1, "2026-12-26"), reviewIngredient("양배추", 1));
  assert.equal(added.unit, "통");
  // 재료를 바꾸면 앞 재료의 통이 남지 않는다
  assert.equal(selectIngredient(added, reviewIngredient("당근", 2), reviewIngredient("양배추", 1)).unit, "개");
  // 재료보다 먼저 고른 단위와 재료를 고른 뒤 바꾼 단위는 사용자가 고른 것이라 둔다
  const typed = { ...blankDraft(1, "2026-12-26"), unit: "팩" };
  assert.equal(selectIngredient(typed, reviewIngredient("돼지고기", 3)).unit, "팩");
  assert.equal(
    selectIngredient({ ...added, unit: "봉" }, reviewIngredient("당근", 2), reviewIngredient("양배추", 1)).unit,
    "봉",
  );
  // AI가 읽은 단위가 비어 화면에서 채운 통도 재료를 바꾸면 다시 채운다
  const filled = selectIngredient({ ...added, ai_index: 0, unit: null }, reviewIngredient("양배추", 1));
  assert.equal(selectIngredient(filled, reviewIngredient("당근", 2), reviewIngredient("양배추", 1)).unit, "개");
  const recognized = { ...blankDraft(1, "2026-12-26"), ai_index: 0, unit: "봉", quantity: 1 };
  assert.equal(selectIngredient(recognized, reviewIngredient("양배추", 1)).unit, "봉");
  assert.equal(selectIngredient({ ...recognized, unit: "판" }, reviewIngredient("양배추", 1)).unit, "통");
});

test("포장 용량이 있는 품목을 통으로 바꾸면 포장 용량으로 저장된다", () => {
  const draft = { ai_index: 0, package_amount: 900, amount_unit: "g", ai_ingredient_id: 1 };
  assert.equal(packagePreview(draft, 1, "통", 1), "900g");
});
