import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 같은 재료 묶음에 쌓기 (같은 재료 묶음 규칙 5-1, 시안 07-2 "이미 있는 재료").
// 무엇을 물을지(findMergeTarget)와 화면이 고른 것을 받아들이는지(resolveChoices, parseSaveRequest)를 본다
const load = createLoader();
const { findMergeTarget, findExistingMatches, resolveChoices, addQuantity, batchQuantityAt, mergedTotals } = load("lib/batch-merge");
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
  assert.equal(addQuantity(500, 300), 800);
  // 소수를 더해도 0.30000000000000004가 되지 않고, 작은 양은 0으로 줄지 않는다
  assert.equal(addQuantity(0.1, 0.2), 0.3);
  assert.equal(addQuantity(0.004, 0.004), 0.008);
});

test("같은 묶음에 여러 번 더하면 다음 장과 등록 확인에 앞에서 더한 양까지 보여 준다", () => {
  // 달걀 6개에 1개, 2개를 더하면 둘째 장의 있는 묶음은 7개, 저장되는 총량은 9개다
  const eggs = { id: 7, quantity: 6, unit: "개", expires_at: null };
  const matches = [
    { index: 0, batch: eggs, incoming: { quantity: 1, unit: "개", expires_at: null } },
    { index: 1, batch: { id: 8, quantity: 500, unit: "g", expires_at: null }, incoming: { quantity: 100, unit: "g", expires_at: null } },
    { index: 2, batch: eggs, incoming: { quantity: 2, unit: "개", expires_at: null } },
  ];
  assert.equal(batchQuantityAt(matches, [], 0), 6);
  assert.equal(batchQuantityAt(matches, [true, true], 2), 7);
  assert.deepEqual([...mergedTotals(matches, [true, false, true])], [[7, 9]]);
  // 앞 장에서 [다른 소비기한으로 저장]을 골랐으면 더하지 않는다
  assert.equal(batchQuantityAt(matches, [false, true], 2), 6);
  assert.deepEqual([...mergedTotals(matches, [false, true, true])], [[8, 600], [7, 8]]);
});

test("고른 것이 빠졌거나 지금 찾은 묶음·소비기한과 다르면 다시 묻는다", () => {
  const matches = [
    { index: 0, batch: { id: 7, quantity: 500, unit: "g", expires_at: "2026-12-30" }, incoming: { quantity: 1, unit: "g", expires_at: null } },
    { index: 2, batch: { id: 8, quantity: 1, unit: "개", expires_at: null }, incoming: { quantity: 1, unit: "개", expires_at: null } },
  ];
  const merge = { index: 0, merge_into: 7, batch_expires_at: "2026-12-30" };
  const separate = { index: 2, merge_into: null, batch_expires_at: null };
  // 처음 누름: 고른 것이 없다
  assert.equal(resolveChoices(matches, null), null);
  // 하나만 골랐다
  assert.equal(resolveChoices(matches, [merge]), null);
  // 그사이 더할 묶음이 바뀌었다
  assert.equal(resolveChoices(matches, [{ ...merge, merge_into: 99 }, separate]), null);
  // 그사이 다른 기기에서 그 묶음의 소비기한을 고쳤다 (창에는 12/29로 보였다)
  assert.equal(resolveChoices(matches, [{ ...merge, batch_expires_at: "2026-12-29" }, separate]), null);
  assert.equal(resolveChoices(matches, [{ ...merge, batch_expires_at: null }, separate]), null);
  // [기존 재료에 더하기]는 묶음 번호와 창에 보여 준 소비기한, [다른 소비기한으로 저장]은 넣지 않는다
  assert.deepEqual([...resolveChoices(matches, [merge, separate])], [[0, { id: 7, expires_at: "2026-12-30" }]]);
  // 물을 것이 없으면 고른 것이 없어도 바로 저장한다. 그사이 사라진 묶음을 고른 것은 버린다
  assert.deepEqual([...resolveChoices([], null)], []);
  assert.deepEqual([...resolveChoices([], [merge])], []);
});

test("저장 요청의 choices는 없거나, 재료 순서마다 한 번씩 묶음 번호와 그 소비기한, 또는 null이다", () => {
  const item = { ai_index: null, ingredient_id: 1, quantity: 1, unit: "개", storage_type: "fridge", purchased_at: null, expires_at: null, expires_source: null };
  const body = (choices) => ({ recognition_id: 3, items: [item, { ...item, ingredient_id: 2 }], ...(choices === undefined ? {} : { choices }) });
  assert.equal(parseSaveRequest(body(undefined), TODAY)?.choices, null);
  assert.equal(parseSaveRequest(body(null), TODAY)?.choices, null);
  assert.deepEqual(
    parseSaveRequest(
      body([
        { index: 1, merge_into: 5, batch_expires_at: "2026-12-30" },
        { index: 0, merge_into: null },
      ]),
      TODAY,
    )?.choices,
    [
      { index: 1, merge_into: 5, batch_expires_at: "2026-12-30" },
      { index: 0, merge_into: null, batch_expires_at: null },
    ],
  );
  // 기한 모름 묶음에 더하면 소비기한은 null로 온다
  assert.deepEqual(parseSaveRequest(body([{ index: 0, merge_into: 5, batch_expires_at: null }]), TODAY)?.choices, [
    { index: 0, merge_into: 5, batch_expires_at: null },
  ]);
  assert.deepEqual(parseSaveRequest(body([]), TODAY)?.choices, []);
  for (const bad of [
    "1",
    [{ index: 0, merge_into: 5, batch_expires_at: null }, { index: 0, merge_into: null }],
    [{ index: 2, merge_into: 5, batch_expires_at: null }],
    [{ index: -1, merge_into: 5, batch_expires_at: null }],
    [{ index: 0.5, merge_into: 5, batch_expires_at: null }],
    [{ index: 0, merge_into: 0, batch_expires_at: null }],
    [{ index: 0, merge_into: "5", batch_expires_at: null }],
    [{ index: 0 }],
    [null],
    // 더하기인데 창에 보여 준 소비기한이 없거나 날짜가 아니다
    [{ index: 0, merge_into: 5 }],
    [{ index: 0, merge_into: 5, batch_expires_at: "2026-02-30" }],
    [{ index: 0, merge_into: 5, batch_expires_at: 20261230 }],
    [
      { index: 0, merge_into: 1, batch_expires_at: null },
      { index: 1, merge_into: 2, batch_expires_at: null },
      { index: 1, merge_into: 3, batch_expires_at: null },
    ],
  ]) {
    assert.equal(parseSaveRequest(body(bad), TODAY), null, JSON.stringify(bad));
  }
});
