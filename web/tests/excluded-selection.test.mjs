import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 못 먹는 재료를 묶음으로 고르는 화면의 계산 (#285). 저장과 추천 계산은 excluded-groups.test.mjs가 본다
const load = createLoader();
const { EXCLUDED_GROUPS, EXCLUDED_GROUP_GRID, resolveExcludedIds } = load("lib/excluded-groups");
const { pickGroup, removeGroup, searchableGroups, stillExcluded, toggleMember, visibleItems } = load(
  "components/ingredient/excluded-selection",
);
const { searchGroups } = load("components/ingredient/search-ingredients");
const { getIngredientPhoto } = load("components/ingredient/ingredient-photos");

const names = [...new Set(EXCLUDED_GROUPS.flatMap(({ members }) => members)), "오이"];
const dictionary = names.map((name, index) => ({ id: index + 1, name }));
const item = (name) => dictionary.find((other) => other.name === name);
const membersOf = (key) => {
  const { members } = EXCLUDED_GROUPS.find((group) => group.key === key);
  return dictionary.filter(({ name }) => members.includes(name));
};
const pick = (...keys) => keys.reduce((groups, key) => pickGroup(groups, key, dictionary), []);
const keysOf = (groups) => groups.map((row) => row.group_key);

test("표는 아홉 칸이고, 칸마다 사진이 있다", () => {
  assert.equal(new Set(EXCLUDED_GROUP_GRID.map(({ key }) => key)).size, 9);
  for (const { key, photoName } of EXCLUDED_GROUP_GRID) {
    assert.ok(getIngredientPhoto(photoName), photoName);
    assert.ok(membersOf(key).some(({ name }) => name === photoName), photoName);
  }
});

test("해산물 전체를 고르면 먼저 고른 소분류를 하나로 합친다", () => {
  assert.deepEqual(keysOf(pick("fish", "egg", "shellfish", "seafood")), ["egg", "seafood"]);
  assert.deepEqual(keysOf(pick("fish", "shellfish")), ["fish", "shellfish"]);
  // 두 번 골라도 끈 재료가 다시 켜지지 않는다
  const off = toggleMember(pick("egg"), "egg", item("마요네즈").id, false);
  assert.deepEqual(pickGroup(off, "egg", dictionary), off);
});

test("소분류에서 끈 재료는 해산물 전체에서도 꺼져 있고, 다른 소분류가 빼던 재료는 계속 빠진다", () => {
  let groups = toggleMember(pick("fish", "crustacean"), "fish", item("멸치").id, false);
  groups = toggleMember(groups, "fish", item("젓갈").id, false);
  assert.ok(resolveExcludedIds([], groups, dictionary).includes(item("젓갈").id));
  assert.deepEqual(pickGroup(groups, "seafood", dictionary), [
    { group_key: "seafood", off_ingredient_ids: [item("멸치").id] },
  ]);
});

test("묶음의 재료를 끄고 다시 켠다. 다른 묶음은 그대로다", () => {
  const groups = pick("egg", "dairy");
  const off = toggleMember(groups, "egg", item("마요네즈").id, false);
  assert.deepEqual(off, [{ group_key: "egg", off_ingredient_ids: [item("마요네즈").id] }, groups[1]]);
  assert.deepEqual(toggleMember(off, "egg", item("마요네즈").id, true), groups);
});

test("껐는데도 계속 빠지는 재료를 알려 준다", () => {
  let groups = pick("fish", "crustacean");
  for (const name of ["젓갈", "멸치", "연어"]) groups = toggleMember(groups, "fish", item(name).id, false);
  const still = stillExcluded({ items: [item("연어")], groups }, "fish", membersOf("fish"));
  assert.deepEqual(still.map(({ name }) => name).sort(), ["연어", "젓갈"]);
  assert.deepEqual(stillExcluded({ items: [], groups: [] }, "fish", membersOf("fish")), []);
});

test("묶음이 이미 빼는 재료는 칩에서 숨기고, 묶음을 풀거나 그 재료를 끄면 다시 보인다", () => {
  const items = [item("오이"), item("새우")];
  const groups = pick("seafood");
  assert.deepEqual(visibleItems({ items, groups }), [item("오이")]);
  assert.deepEqual(visibleItems({ items, groups: removeGroup(groups, "seafood") }), items);
  assert.deepEqual(visibleItems({ items, groups: toggleMember(groups, "seafood", item("새우").id, false) }), items);
});

test("묶음은 이름의 일부로 찾고, 이미 고른 묶음은 나오지 않는다", () => {
  const search = (query, groups = []) => searchGroups(query, searchableGroups(groups)).map(({ key }) => key);
  assert.deepEqual(search("갑각류"), ["crustacean"]);
  assert.deepEqual(search("새 우"), ["crustacean"]);
  assert.deepEqual(search("토마토"), ["tomato"]);
  assert.deepEqual(search(" "), []);
  assert.deepEqual(search("토마토", pick("tomato")), []);
  // 해산물 전체를 골랐으면 소분류는 이미 고른 것이다
  assert.deepEqual(search("갑각류", pick("seafood")), []);
  assert.deepEqual(search("해산물", pick("fish")), ["seafood"]);
});
