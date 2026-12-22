import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 홈 대시보드 (HOME-1). 임박 재료, 보관 위치별 개수, 추천을 거를 재료 번호
const { summarizeHome, HOME_EXPIRING_LIMIT } = createLoader()("lib/home-dashboard");

const TODAY = "2026-12-21";

let nextId = 1;
function row(expiresAt, { ingredientId, storage = "fridge" } = {}) {
  const id = nextId++;
  return { id, ingredient_id: ingredientId ?? id, expires_at: expiresAt, storage_type: storage };
}

test("지남과 임박만 고르고, 받은 순서(소비기한 가까운 순)를 그대로 둔다", () => {
  const expired = row("2026-12-19");
  const today = row("2026-12-21");
  const edge = row("2026-12-24"); // 3일 남음: 임박
  const fresh = row("2026-12-25"); // 4일 남음: 여유
  const unknown = row(null); // 소비기한 모름
  const summary = summarizeHome([expired, today, edge, fresh, unknown], TODAY);
  assert.deepEqual(summary.expiring, [expired, today, edge]);
  assert.equal(summary.expiringCount, 3);
  assert.equal(summary.total, 5);
});

test("임박 재료는 5개까지 보여 주고, 개수는 전체를 센다", () => {
  const rows = Array.from({ length: 7 }, () => row("2026-12-22"));
  const summary = summarizeHome(rows, TODAY);
  assert.equal(HOME_EXPIRING_LIMIT, 5);
  assert.deepEqual(summary.expiring, rows.slice(0, 5));
  assert.equal(summary.expiringCount, 7);
});

test("추천을 거를 재료 번호는 임박 재료만이고 지난 재료는 뺀다. 같은 재료는 한 번만 넣는다", () => {
  // 추천 계산은 지난 재료를 가진 재료로 세지 않아서, 지난 재료로 거르면 그 재료가 "부족"으로 뜨는 레시피가 나온다
  const rows = [
    row("2026-12-20", { ingredientId: 10 }), // 지남: 화면에는 보이지만 거르기에는 안 넣는다
    row("2026-12-21", { ingredientId: 20 }),
    row("2026-12-22", { ingredientId: 30 }),
    row("2026-12-23", { ingredientId: 20 }), // 같은 재료를 두 번 넣었다
    row("2026-12-30", { ingredientId: 40 }), // 여유라 빠진다
  ];
  const summary = summarizeHome(rows, TODAY);
  assert.deepEqual(summary.expiring.map((item) => item.ingredient_id), [10, 20, 30, 20]);
  assert.deepEqual(summary.expiringIngredientIds, [20, 30]);
});

test("화면에 보이는 5개 밖의 임박 재료도 거르기에 넣고, 10개까지만 넣는다", () => {
  const rows = Array.from({ length: 12 }, (_, index) => row("2026-12-22", { ingredientId: 100 + index }));
  const summary = summarizeHome(rows, TODAY);
  assert.equal(summary.expiring.length, 5);
  assert.deepEqual(summary.expiringIngredientIds, [100, 101, 102, 103, 104, 105, 106, 107, 108, 109]);
});

test("지난 재료만 있으면 거를 재료가 없어 전체 추천이 된다", () => {
  const rows = Array.from({ length: 6 }, (_, index) => row("2026-12-19", { ingredientId: 200 + index }));
  const summary = summarizeHome(rows, TODAY);
  assert.equal(summary.expiringCount, 6);
  assert.deepEqual(summary.expiringIngredientIds, []);
});

test("보관 위치별 개수는 임박과 상관없이 있음인 재료를 모두 센다", () => {
  const rows = [
    row("2026-12-22", { storage: "fridge" }),
    row("2027-01-30", { storage: "fridge" }),
    row(null, { storage: "freezer" }),
    row("2026-12-01", { storage: "room" }),
    row("2026-12-30", { storage: "냉장" }), // 정해진 코드 밖의 값은 세지 않는다
  ];
  assert.deepEqual(summarizeHome(rows, TODAY).storageCounts, { fridge: 2, freezer: 1, room: 1 });
});

test("재료가 없으면 모두 0이다", () => {
  const summary = summarizeHome([], TODAY);
  assert.equal(summary.total, 0);
  assert.deepEqual(summary.expiring, []);
  assert.equal(summary.expiringCount, 0);
  assert.deepEqual(summary.storageCounts, { fridge: 0, freezer: 0, room: 0 });
  assert.deepEqual(summary.expiringIngredientIds, []);
});
