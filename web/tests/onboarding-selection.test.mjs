import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 온보딩에서 고른 것. [건너뛰기]는 isChanged가 false면 저장하지 않으므로, 하나라도 놓치면 고른 것이 사라진다
const { toSelection } = createLoader()("app/(no-tabs)/onboarding/selection");

const shown = { stapleIds: [1, 2], excludedIds: [10] };
const select = (changes) =>
  toSelection({ owned: [], staples: new Set([1, 2]), excluded: [{ id: 10 }], shown, ...changes });

test("처음 보여 준 그대로면 바뀐 것이 없다", () => {
  assert.equal(select({}).isChanged, false);
  assert.equal(
    toSelection({ owned: [], staples: new Set(), excluded: [], shown: { stapleIds: [], excludedIds: [] } }).isChanged,
    false,
  );
  // 뺐다가 다시 골라 순서만 달라졌다
  assert.equal(select({ staples: new Set([2, 1]) }).isChanged, false);
});

test("하나라도 고르거나 빼면 바뀐 것이다", () => {
  for (const changes of [
    { owned: [{ id: 5 }] },
    { staples: new Set([1, 2, 3]) },
    { staples: new Set([1]) },
    { excluded: [{ id: 10 }, { id: 11 }] },
    { excluded: [] },
  ]) assert.equal(select(changes).isChanged, true, JSON.stringify(changes));
});

test("보여 준 것 가운데 빠진 것만 뺀 것으로 보낸다", () => {
  assert.deepEqual(select({ owned: [{ id: 5 }], staples: new Set([2, 3]), excluded: [{ id: 11 }] }), {
    ingredientIds: [5],
    stapleIds: [2, 3],
    excludedIds: [11],
    removedStapleIds: [1],
    removedExcludedIds: [10],
    isChanged: true,
  });
});
