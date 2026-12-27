import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 마이페이지 재료 설정 카드 (시안 04 v7). 보유 양념과 제외 재료를 칩으로 보여 준다
const load = createLoader();
const card = load("lib/ingredient-prefs-card");
const { EXCLUDED_GROUPS } = load("lib/excluded-groups");
const { formatHiddenCount, PREF_CHIP_LIMIT } = card;
const dictionary = [...new Set(EXCLUDED_GROUPS.flatMap(({ members }) => members))].map((name, index) => ({
  name, id: index + 100,
}));
const summarizeIngredientPrefs = (rows, groups = []) => card.summarizeIngredientPrefs(rows, groups, dictionary);

// 시험용 사전 번호. 같은 이름은 같은 번호다
const IDS = { 간장: 1, 물: 2, 양파: 3, 오이: 4, 고수: 5, 설탕: 6, 참기름: 7, 고추장: 8, 된장: 9, 소금: 10 };

function row(kind, name, { seasoning = false, always = false, id = IDS[name] } = {}) {
  return { kind, ingredient_id: id, ingredients: { name, is_basic_seasoning: seasoning, is_always_available: always } };
}
// 칩은 이름으로 비교해 읽기 쉽게 한다
const names = (chips) => ({ shown: chips.shown.map((chip) => chip.name), hidden: chips.hidden });

test("재료 설정 화면과 같은 기준: 물은 빼고, 보유 양념은 사전의 기본 양념만 넣는다", () => {
  const summary = summarizeIngredientPrefs([
    row("staple", "간장", { seasoning: true }),
    row("staple", "물", { seasoning: true, always: true }),
    row("staple", "양파"), // 고른 뒤에 기본 양념이 아니게 된 재료
    row("excluded", "오이"),
    row("excluded", "물", { always: true }),
    { kind: "excluded", ingredient_id: 99, ingredients: null }, // 사전에서 없어진 재료
    row("other", "고수"),
  ]);
  assert.deepEqual(summary, {
    staples: { shown: [{ id: 1, name: "간장" }], hidden: 0 },
    excluded: { shown: [{ id: 4, name: "오이" }], hidden: 0 },
  });
});

test("이름순으로 4개까지 칩으로 보이고, 넘으면 나머지 수를 센다", () => {
  assert.equal(PREF_CHIP_LIMIT, 4);
  const seasonings = ["설탕", "간장", "참기름", "고추장", "된장", "소금"].map((name) =>
    row("staple", name, { seasoning: true }),
  );
  const summary = summarizeIngredientPrefs([...seasonings, row("excluded", "오이"), row("excluded", "고수")]);
  assert.deepEqual(names(summary.staples), { shown: ["간장", "고추장", "된장", "설탕"], hidden: 2 });
  assert.deepEqual(names(summary.excluded), { shown: ["고수", "오이"], hidden: 0 });

  // 딱 4개면 줄이지 않는다
  const four = summarizeIngredientPrefs(seasonings.slice(0, 4));
  assert.deepEqual(names(four.staples), { shown: ["간장", "고추장", "설탕", "참기름"], hidden: 0 });
});

test("같은 재료는 사전 번호로 가려 한 번만 세고, 고른 것이 없으면 빈 묶음이다", () => {
  const summary = summarizeIngredientPrefs([row("excluded", "오이"), row("excluded", "오이")]);
  assert.deepEqual(summary.excluded, { shown: [{ id: 4, name: "오이" }], hidden: 0 });
  // 이름이 같아도 번호가 다르면 다른 재료다 (이름으로 비교하지 않는다)
  const twins = summarizeIngredientPrefs([row("excluded", "오이", { id: 40 }), row("excluded", "오이", { id: 4 })]);
  assert.deepEqual(twins.excluded.shown, [
    { id: 4, name: "오이" },
    { id: 40, name: "오이" },
  ]);
  assert.deepEqual(summarizeIngredientPrefs([]), {
    staples: { shown: [], hidden: 0 },
    excluded: { shown: [], hidden: 0 },
  });
});

test("줄인 수는 '외 N개'로 쓴다", () => {
  assert.equal(formatHiddenCount(2), "외 2개");
});

test("고른 묶음은 칩 하나로 앞에 오고, 묶음이 이미 빼는 재료는 따로 세지 않는다", () => {
  const shrimp = dictionary.find(({ name }) => name === "새우");
  const anchovy = dictionary.find(({ name }) => name === "멸치");
  const rows = [row("excluded", "오이"), row("excluded", "새우", shrimp), row("excluded", "멸치", anchovy)];
  const { excluded } = summarizeIngredientPrefs(rows, [
    { group_key: "tomato", off_ingredient_ids: [] },
    // 멸치는 묶음에서 껐지만 하나씩 골라서 따로 보인다
    { group_key: "seafood", off_ingredient_ids: [anchovy.id] },
  ]);
  assert.deepEqual(names(excluded), { shown: ["해산물 53/54", "토마토", "멸치", "오이"], hidden: 0 });
  assert.deepEqual(names(summarizeIngredientPrefs(rows).excluded), { shown: ["멸치", "새우", "오이"], hidden: 0 });
});

test("전부 끈 묶음은 세지 않고 따로 고른 재료는 남긴다", () => {
  const seafood = EXCLUDED_GROUPS.find(({ key }) => key === "seafood");
  const members = dictionary.filter(({ name }) => seafood.members.includes(name));
  const group = { group_key: "seafood", off_ingredient_ids: members.map(({ id }) => id) };
  assert.deepEqual(names(summarizeIngredientPrefs([], [group]).excluded), { shown: [], hidden: 0 });
  const picked = row("excluded", members[0].name, members[0]);
  assert.deepEqual(names(summarizeIngredientPrefs([picked], [group]).excluded), { shown: [members[0].name], hidden: 0 });
});

test("현재 사전에 있는 재료만 세고 이미 사라진 번호는 무시한다", () => {
  const ingredients = [{ id: 1, name: "새우" }, { id: 2, name: "멸치" }];
  const group = { group_key: "seafood", off_ingredient_ids: [1, 99] };
  assert.deepEqual(names(card.summarizeIngredientPrefs([], [group], ingredients).excluded), {
    shown: ["해산물 1/2"], hidden: 0,
  });
});

test("묶음도 4개까지만 칩으로 보인다", () => {
  const groups = ["egg", "dairy", "wheat", "soy", "nut"].map((group_key) => ({ group_key, off_ingredient_ids: [] }));
  assert.deepEqual(names(summarizeIngredientPrefs([row("excluded", "오이")], groups).excluded), {
    shown: ["달걀", "유제품", "밀", "콩·두부"],
    hidden: 2,
  });
});
