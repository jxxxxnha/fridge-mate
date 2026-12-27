import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 온보딩에서 고른 것. [건너뛰기]는 isChanged가 false면 저장하지 않으므로, 하나라도 놓치면 고른 것이 사라진다
const { toSelection } = createLoader()("app/(no-tabs)/onboarding/selection");

const egg = { group_key: "egg", off_ingredient_ids: [7, 8] };
const dairy = { group_key: "dairy", off_ingredient_ids: [] };
const shown = { stapleIds: [1, 2], excludedIds: [10], groups: [egg] };
const select = ({ items = [{ id: 10 }], groups = [egg], ...changes }) =>
  toSelection({ owned: [], staples: new Set([1, 2]), excluded: { items, groups }, shown, ...changes });

test("처음 보여 준 그대로면 바뀐 것이 없다", () => {
  assert.equal(select({}).isChanged, false);
  assert.equal(
    toSelection({
      owned: [], staples: new Set(), excluded: { items: [], groups: [] }, shown: { stapleIds: [], excludedIds: [], groups: [] },
    }).isChanged,
    false,
  );
  // 뺐다가 다시 골라 순서만 달라졌다
  assert.equal(select({ staples: new Set([2, 1]), groups: [{ ...egg, off_ingredient_ids: [8, 7] }] }).isChanged, false);
});

test("하나라도 고르거나 빼면 바뀐 것이다", () => {
  for (const changes of [
    { owned: [{ id: 5 }] },
    { staples: new Set([1, 2, 3]) },
    { staples: new Set([1]) },
    { items: [{ id: 10 }, { id: 11 }] },
    { items: [] },
    { groups: [egg, dairy] },
    { groups: [] },
    { groups: [{ ...egg, off_ingredient_ids: [7] }] },
  ]) assert.equal(select(changes).isChanged, true, JSON.stringify(changes));
});

test("보여 준 것 가운데 빠진 것만 뺀 것으로 보낸다", () => {
  assert.deepEqual(select({ owned: [{ id: 5 }], staples: new Set([2, 3]), items: [{ id: 11 }], groups: [dairy] }), {
    ingredientIds: [5],
    stapleIds: [2, 3],
    excludedIds: [11],
    removedStapleIds: [1],
    removedExcludedIds: [10],
    excludedGroups: [dairy],
    removedGroupKeys: ["egg"],
    isChanged: true,
  });
});

test("그대로 둔 묶음은 보내지 않는다. 다른 기기에서 다시 켠 재료를 끈 채로 덮어쓰지 않는다", () => {
  assert.deepEqual(select({ groups: [egg, dairy] }).excludedGroups, [dairy]);
  const changed = { ...egg, off_ingredient_ids: [7] };
  assert.deepEqual(select({ groups: [changed] }).excludedGroups, [changed]);
  assert.deepEqual(select({ groups: [changed] }).removedGroupKeys, []);
});
