import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 같은 재료 묶음에 쌓기 (같은 재료 묶음 규칙 5-1, 시안 07-2 "이미 있는 재료").
// 무엇을 물을지(findMergeTarget)와 화면이 고른 것을 받아들이는지(resolveChoices, parseSaveRequest)를 본다
const load = createLoader();
const { findMergeTarget, findExistingMatches, resolveChoices, mergedQuantity } = load("lib/batch-merge");
const { parseSaveRequest } = load("lib/recognition-save");

const TODAY = "2026-12-27";
const batch = (id, change = {}) => ({
  id,
  ingredient_id: 1,
  storage_type: "fridge",
  unit: "g",
  quantity: 500,
  expires_at: "2026-12-30",
  ...change,
});
const incoming = (change = {}) => ({
  ingredient_id: 1,
  storage_type: "fridge",
  unit: "g",
  quantity: 1000,
  expires_at: "2026-12-30",
  ...change,
});

test("소비기한을 알면 같은 곳·재료·단위에 소비기한까지 같은 묶음만 고른다", () => {
  const existing = [batch(1, { expires_at: "2026-12-29" }), batch(2), batch(3)];
  assert.equal(findMergeTarget(incoming(), existing, TODAY)?.id, 2);
  // 소비기한이 다르면 묻지 않고 새 묶음이다 (디자인 담당 결정)
  assert.equal(findMergeTarget(incoming({ expires_at: "2026-12-31" }), existing, TODAY), null);
  // 단위가 다르면 더할 수 없다 (500g과 1통)
  assert.equal(findMergeTarget(incoming({ unit: "통" }), existing, TODAY), null);
  // 냉장·냉동·실온은 따로다
  assert.equal(findMergeTarget(incoming({ storage_type: "freezer" }), existing, TODAY), null);
  assert.equal(findMergeTarget(incoming({ ingredient_id: 9 }), existing, TODAY), null);
  assert.equal(findMergeTarget(incoming(), [], TODAY), null);
});

test("기한이 지난 묶음에는 더하지 않고, 오늘까지인 묶음에는 더한다", () => {
  const existing = [batch(1, { expires_at: "2026-12-26" }), batch(2, { expires_at: TODAY })];
  assert.equal(findMergeTarget(incoming({ expires_at: "2026-12-26" }), existing, TODAY), null);
  assert.equal(findMergeTarget(incoming({ expires_at: TODAY }), existing, TODAY)?.id, 2);
});

test("수량을 모르는 묶음에는 더하지 않는다 (#344)", () => {
  assert.equal(findMergeTarget(incoming(), [batch(1, { quantity: null })], TODAY), null);
  assert.equal(findMergeTarget(incoming({ expires_at: null }), [batch(1, { quantity: null, expires_at: null }), batch(2)], TODAY)?.id, 2);
});

test("소비기한을 모르면 기한 모름 묶음, 없으면 기한이 가장 가까운 묶음을 고른다", () => {
  const unknown = incoming({ expires_at: null });
  const dated = [batch(1, { expires_at: "2027-01-05" }), batch(2, { expires_at: "2026-12-28" }), batch(3, { expires_at: "2026-12-20" })];
  assert.equal(findMergeTarget(unknown, dated, TODAY)?.id, 2);
  assert.equal(findMergeTarget(unknown, [...dated, batch(4, { expires_at: null })], TODAY)?.id, 4);
  // 지난 묶음만 있으면 물을 것이 없다
  assert.equal(findMergeTarget(unknown, [batch(3, { expires_at: "2026-12-20" })], TODAY), null);
  // 소비기한을 아는 재료는 기한 모름 묶음에 더하지 않는다
  assert.equal(findMergeTarget(incoming(), [batch(4, { expires_at: null })], TODAY), null);
});

test("물을 재료는 저장 요청의 순서와 더할 묶음, 새로 넣는 양을 들고 있다", () => {
  const existing = [batch(7, { quantity: 500 })];
  const matches = findExistingMatches(
    [incoming({ ingredient_id: 2 }), incoming({ quantity: 300 }), incoming({ expires_at: "2027-01-01" })],
    existing,
    TODAY,
  );
  assert.deepEqual(matches, [
    {
      index: 1,
      batch: { id: 7, quantity: 500, unit: "g", expires_at: "2026-12-30" },
      incoming: { quantity: 300, unit: "g", expires_at: "2026-12-30" },
    },
  ]);
  assert.equal(mergedQuantity(matches[0]), 800);
  // 소수를 더해도 0.30000000000000004가 되지 않는다
  assert.equal(
    mergedQuantity({ index: 0, batch: { id: 1, quantity: 0.1, unit: "L", expires_at: null }, incoming: { quantity: 0.2, unit: "L", expires_at: null } }),
    0.3,
  );
});

test("고른 것이 빠졌거나 지금 찾은 묶음과 다르면 다시 묻는다", () => {
  const matches = [
    { index: 0, batch: { id: 7, quantity: 500, unit: "g", expires_at: null }, incoming: { quantity: 1, unit: "g", expires_at: null } },
    { index: 2, batch: { id: 8, quantity: 1, unit: "개", expires_at: null }, incoming: { quantity: 1, unit: "개", expires_at: null } },
  ];
  // 처음 누름: 고른 것이 없다
  assert.equal(resolveChoices(matches, null), null);
  // 하나만 골랐다
  assert.equal(resolveChoices(matches, [{ index: 0, merge_into: 7 }]), null);
  // 그사이 더할 묶음이 바뀌었다
  assert.equal(resolveChoices(matches, [{ index: 0, merge_into: 99 }, { index: 2, merge_into: null }]), null);
  // [기존 재료에 더하기]는 묶음 번호, [다른 소비기한으로 저장]은 넣지 않는다
  assert.deepEqual(
    [...resolveChoices(matches, [{ index: 0, merge_into: 7 }, { index: 2, merge_into: null }])],
    [[0, 7]],
  );
  // 물을 것이 없으면 고른 것이 없어도 바로 저장한다. 그사이 사라진 묶음을 고른 것은 버린다
  assert.deepEqual([...resolveChoices([], null)], []);
  assert.deepEqual([...resolveChoices([], [{ index: 0, merge_into: 7 }])], []);
});

test("저장 요청의 choices는 없거나, 재료 순서마다 한 번씩 묶음 번호나 null이다", () => {
  const item = { ai_index: null, ingredient_id: 1, quantity: 1, unit: "개", storage_type: "fridge", purchased_at: null, expires_at: null, expires_source: null };
  const body = (choices) => ({ recognition_id: 3, items: [item, { ...item, ingredient_id: 2 }], ...(choices === undefined ? {} : { choices }) });
  assert.equal(parseSaveRequest(body(undefined), TODAY)?.choices, null);
  assert.equal(parseSaveRequest(body(null), TODAY)?.choices, null);
  assert.deepEqual(parseSaveRequest(body([{ index: 1, merge_into: 5 }, { index: 0, merge_into: null }]), TODAY)?.choices, [
    { index: 1, merge_into: 5 },
    { index: 0, merge_into: null },
  ]);
  assert.deepEqual(parseSaveRequest(body([]), TODAY)?.choices, []);
  for (const bad of [
    "1",
    [{ index: 0, merge_into: 5 }, { index: 0, merge_into: null }],
    [{ index: 2, merge_into: 5 }],
    [{ index: -1, merge_into: 5 }],
    [{ index: 0.5, merge_into: 5 }],
    [{ index: 0, merge_into: 0 }],
    [{ index: 0, merge_into: "5" }],
    [{ index: 0 }],
    [null],
    [{ index: 0, merge_into: 1 }, { index: 1, merge_into: 2 }, { index: 1, merge_into: 3 }],
  ]) {
    assert.equal(parseSaveRequest(body(bad), TODAY), null, JSON.stringify(bad));
  }
});
