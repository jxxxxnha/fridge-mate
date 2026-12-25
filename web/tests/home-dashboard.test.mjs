import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 홈 냉장고 문 (HOME-1, DESIGN-4). "오늘 먹을 것" 메모의 임박 재료, 추천을 거를 재료 번호, 날짜 자석
const { summarizeHome, getHomeDate, HOME_EXPIRING_LIMIT } = createLoader()("lib/home-dashboard");

const TODAY = "2026-12-21";

let nextId = 1;
function row(expiresAt, { ingredientId } = {}) {
  const id = nextId++;
  return { id, ingredient_id: ingredientId ?? id, expires_at: expiresAt };
}

test("임박 재료만 고르고, 받은 순서(소비기한 가까운 순)와 남은 날을 그대로 둔다. 지난 재료는 수만 센다", () => {
  const expired = row("2026-12-19"); // 2일 지남: 메모의 줄과 임박 수에 넣지 않는다
  const today = row("2026-12-21");
  const edge = row("2026-12-24"); // 3일 남음: 임박
  const fresh = row("2026-12-25"); // 4일 남음: 여유
  const unknown = row(null); // 소비기한 미등록
  const summary = summarizeHome([expired, today, edge, fresh, unknown], TODAY);
  assert.deepEqual(summary.expiring, [
    { item: today, daysLeft: 0 },
    { item: edge, daysLeft: 3 },
  ]);
  assert.equal(summary.expiringCount, 2);
  assert.equal(summary.expiredCount, 1);
  assert.equal(summary.total, 5);
});

test("지난 재료가 앞에 3개 넘게 있어도 메모에는 그 뒤의 임박 재료가 나온다", () => {
  const expired = Array.from({ length: 4 }, () => row("2026-12-12")); // 9일 지남
  const soon = [row("2026-12-22"), row("2026-12-23")];
  const summary = summarizeHome([...expired, ...soon, row("2026-12-30")], TODAY);
  assert.deepEqual(
    summary.expiring.map(({ item, daysLeft }) => [item, daysLeft]),
    [
      [soon[0], 1],
      [soon[1], 2],
    ],
  );
  assert.equal(summary.expiringCount, 2);
  assert.equal(summary.expiredCount, 4);
});

test("메모에는 임박 재료를 3개까지 보여 주고, 개수는 전체를 센다", () => {
  const rows = Array.from({ length: 7 }, () => row("2026-12-22"));
  const summary = summarizeHome(rows, TODAY);
  assert.equal(HOME_EXPIRING_LIMIT, 3);
  assert.deepEqual(
    summary.expiring.map(({ item }) => item),
    rows.slice(0, 3),
  );
  assert.equal(summary.expiringCount, 7);
});

test("추천을 거를 재료 번호는 임박 재료만이고 지난 재료는 뺀다. 같은 재료는 한 번만 넣는다", () => {
  // 추천 계산은 지난 재료를 가진 재료로 세지 않아서, 지난 재료로 거르면 그 재료가 "부족"으로 뜨는 레시피가 나온다
  const rows = [
    row("2026-12-20", { ingredientId: 10 }), // 지남: 메모의 줄에도 거르기에도 넣지 않는다
    row("2026-12-21", { ingredientId: 20 }),
    row("2026-12-22", { ingredientId: 30 }),
    row("2026-12-23", { ingredientId: 20 }), // 같은 재료를 두 번 넣었다
    row("2026-12-30", { ingredientId: 40 }), // 여유라 빠진다
  ];
  const summary = summarizeHome(rows, TODAY);
  assert.deepEqual(
    summary.expiring.map(({ item }) => item.ingredient_id),
    [20, 30, 20],
  );
  assert.equal(summary.expiringCount, 3);
  assert.equal(summary.expiredCount, 1);
  assert.deepEqual(summary.expiringIngredientIds, [20, 30]);
});

test("메모에 보이는 3개 밖의 임박 재료도 거르기에 넣고, 10개까지만 넣는다", () => {
  const rows = Array.from({ length: 12 }, (_, index) => row("2026-12-22", { ingredientId: 100 + index }));
  const summary = summarizeHome(rows, TODAY);
  assert.equal(summary.expiring.length, 3);
  assert.deepEqual(summary.expiringIngredientIds, [100, 101, 102, 103, 104, 105, 106, 107, 108, 109]);
});

test("지난 재료만 있으면 메모에 줄이 없고, 거를 재료가 없어 전체 추천이 된다", () => {
  const rows = Array.from({ length: 6 }, (_, index) => row("2026-12-19", { ingredientId: 200 + index }));
  const summary = summarizeHome(rows, TODAY);
  assert.deepEqual(summary.expiring, []);
  assert.equal(summary.expiringCount, 0);
  assert.equal(summary.expiredCount, 6);
  assert.deepEqual(summary.expiringIngredientIds, []);
});

test("재료가 없으면 모두 0이다", () => {
  const summary = summarizeHome([], TODAY);
  assert.equal(summary.total, 0);
  assert.deepEqual(summary.expiring, []);
  assert.equal(summary.expiringCount, 0);
  assert.equal(summary.expiredCount, 0);
  assert.deepEqual(summary.expiringIngredientIds, []);
});

test("날짜 자석은 앞의 0 없이 월과 일을 쓰고, 요일을 붙인다", () => {
  assert.deepEqual(getHomeDate("2026-12-23"), { month: "12", day: "23", weekday: "수요일" });
  assert.deepEqual(getHomeDate("2027-01-05"), { month: "1", day: "5", weekday: "화요일" });
  assert.deepEqual(getHomeDate("2028-02-29"), { month: "2", day: "29", weekday: "화요일" });
  assert.deepEqual(getHomeDate("2026-11-01"), { month: "11", day: "1", weekday: "일요일" });
});
