import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createLoader } from "./load-module.mjs";

// 냉장고 안 장면에 재료를 놓는 규칙 (DESIGN-4 시안 02). 시안의 fridge-layout.js와 같은 칸에 놓는지 본다
const { layoutFridge, FREEZER_SLOTS, FRIDGE_SLOTS } = createLoader()("lib/fridge-layout");

const here = path.dirname(fileURLToPath(import.meta.url));
const demo = createRequire(import.meta.url)(path.join(here, "../../docs/design/fridge-recipe/motion-demo/fridge-layout.js"));

const TODAY = "2026-12-16";
const day = (offset) => new Date(Date.UTC(2026, 11, 16 + offset)).toISOString().slice(0, 10);
const row = (id, storageType, daysLeft) => ({ id, name: `재료${id}`, storageType, expiresAt: daysLeft === null ? null : day(daysLeft) });

// 시안 데모의 예시 재료 16개 (fridge-demo.html SAMPLE). 남은 날 3일인 재료가 없어 시안(2일)과 임박 기준이 같다.
// 이름은 시안 그림 표(CATALOG)의 재료다. 9번은 표에 없는 재료(배율 1, 기울기 0)
const SAMPLE = [
  [1, "freezer", 30, "소고기", "beef"], [2, "freezer", 40, "돼지고기", "pork_belly"], [3, "freezer", 60, "멸치", "anchovy"],
  [4, "fridge", 0, "두부", "tofu"], [5, "fridge", -1, "팽이버섯", "enoki"], [6, "fridge", 2, "애호박", "zucchini"],
  [7, "fridge", 12, "달걀", "egg"], [8, "fridge", null, "김치", "kimchi"], [9, "fridge", 5, "우유", "milk"],
  [10, "fridge", 9, "감자", "potato"], [11, "fridge", 7, "토마토", "tomato"], [12, "fridge", 4, "시금치", "spinach"],
  [13, "fridge", 6, "브로콜리", "broccoli"], [14, "fridge", 8, "양파", "onion"], [15, "fridge", 6, "대파", "green_onion"],
  [16, "room", null, "감자", "potato"],
];

test("시안 데모와 같은 재료를 같은 칸, 같은 자리, 같은 크기로 놓는다", () => {
  const ours = layoutFridge(SAMPLE.map(([id, storageType, d, name]) => ({ ...row(id, storageType, d), name })), TODAY);
  const theirs = demo.layoutFridge(SAMPLE.map(([id, storage, daysLeft, name, key]) => ({ id, name, key, storage, daysLeft })));
  assert.deepEqual(
    ours.items.map((item) => [item.id, item.slot.id, item.urgent, item.x, item.y, item.size, item.rotate]),
    theirs.items.map((item) => [item.id, item.slot, item.urgent, item.x, item.y, item.w, item.r]),
  );
  assert.deepEqual([ours.fridge, ours.freezer], [theirs.counts.fridge, theirs.counts.freezer]);
});

test("칸 자리는 시안 표 그대로다", () => {
  const pick = ({ id, cx, floor, z }) => ({ id, cx, floor, z });
  assert.deepEqual(FREEZER_SLOTS.map(pick), demo.SLOTS.freezer.map(pick));
  assert.deepEqual(FRIDGE_SLOTS.map(pick), demo.SLOTS.fridge.map(pick));
});

test("임박은 냉장고 목록과 같은 3일 기준이고, 임박 재료가 눈높이 가운데 칸부터 앉는다", () => {
  const layout = layoutFridge([row(1, "fridge", 10), row(2, "fridge", 3), row(3, "fridge", -2), row(4, "fridge", null)], TODAY);
  assert.deepEqual(layout.items.map((item) => [item.id, item.slot.id, item.urgent, item.daysLeft]), [
    [3, "A2", true, -2],
    [2, "A3", true, 3],
    [1, "A1", false, 10],
    [4, "A4", false, null],
  ]);
});

test("실온 재료는 장면에 없고, 칸보다 많은 재료는 개수에만 센다", () => {
  const rows = [
    ...Array.from({ length: 5 }, (_, i) => row(100 + i, "freezer", i)),
    ...Array.from({ length: 15 }, (_, i) => row(200 + i, "fridge", 10 + i)),
    row(300, "room", 0),
  ];
  const layout = layoutFridge(rows, TODAY);
  assert.equal(layout.items.length, 3 + 11);
  assert.equal(layout.freezer, 5);
  assert.equal(layout.fridge, 15);
  assert.ok(layout.items.every((item) => item.storageType !== "room"));
  // 냉동은 남은 날 적은 순으로 앞 3개
  assert.deepEqual(layout.items.filter((item) => item.storageType === "freezer").map((item) => item.id), [100, 101, 102]);
});

test("재료가 없거나 실온 재료만 있으면 놓을 재료가 없다", () => {
  assert.deepEqual(layoutFridge([], TODAY), { items: [], fridge: 0, freezer: 0 });
  assert.deepEqual(layoutFridge([row(1, "room", 1)], TODAY), { items: [], fridge: 0, freezer: 0 });
});

test("남은 날이 같으면 받은 순서(냉장고 목록 순서)를 지킨다", () => {
  const layout = layoutFridge([row(5, "fridge", 7), row(2, "fridge", 7), row(9, "fridge", 7)], TODAY);
  assert.deepEqual(layout.items.map((item) => item.id), [5, 2, 9]);
});
