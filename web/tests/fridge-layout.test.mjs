import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createLoader } from "./load-module.mjs";

// 냉장고 안 장면에 재료를 놓는 규칙 (DESIGN-4 시안 02). 시안의 fridge-layout.js와 같은 칸에 놓는지 본다
const load = createLoader();
const {
  layoutFridge,
  layoutRoom,
  groupRows,
  countExpiringGroups,
  countRoomKinds,
  countUseFirst,
  pourTiming,
  recentItemIds,
  FREEZER_SLOTS,
  FRIDGE_SLOTS,
  ROOM_SLOTS,
} = load("lib/fridge-layout");
const { afterRegisterPath } = load("lib/after-register");

const here = path.dirname(fileURLToPath(import.meta.url));
const demo = createRequire(import.meta.url)(path.join(here, "../../docs/design/fridge-recipe/motion-demo/fridge-layout.js"));
// 칸 자리와 움직임은 시안 그대로이고, 채우는 순서만 다르다. 시안은 눈높이 가운데 칸(A2)부터, 앱은 왼쪽 칸(A1)부터 채운다
demo.SLOTS.fridge.sort((a, b) => a.id.localeCompare(b.id));
// 대파는 시안(1.6배, 45도)과 달리 잎이 오른쪽 위를 향하게 세운다
Object.assign(demo.CATALOG.green_onion, { scale: 1.4, rotate: 10 });

const TODAY = "2026-12-16";
const day = (offset) => new Date(Date.UTC(2026, 11, 16 + offset)).toISOString().slice(0, 10);
// 재료 번호는 따로 주지 않으면 줄 번호와 같다. 줄마다 다른 재료라 묶이지 않는다
const row = (id, storageType, daysLeft, ingredientId = id, quantity = 1, unit = "개") => ({
  id,
  ingredientId,
  name: `재료${ingredientId}`,
  storageType,
  expiresAt: daysLeft === null ? null : day(daysLeft),
  quantity,
  unit,
});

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
    ours.pages[0].map((item) => [item.id, item.slot.id, item.urgent, item.x, item.y, item.size, item.rotate]),
    theirs.items.map((item) => [item.id, item.slot, item.urgent, item.x, item.y, item.w, item.r]),
  );
  assert.deepEqual([ours.fridge, ours.freezer], [theirs.counts.fridge, theirs.counts.freezer]);
  // 시안은 칸에 못 놓은 재료(냉장 12개 중 1개)를 개수에만 센다. 앱에서는 그 재료가 둘째 장에 앉는다
  assert.equal(ours.pages.length, 2);
  assert.equal(ours.pages[1].length, theirs.counts.hiddenFridge + theirs.counts.hiddenFreezer);
});

test("칸 자리는 시안 표 그대로다", () => {
  const pick = ({ id, cx, floor, z }) => ({ id, cx, floor, z });
  assert.deepEqual(FREEZER_SLOTS.map(pick), demo.SLOTS.freezer.map(pick));
  assert.deepEqual(FRIDGE_SLOTS.map(pick), demo.SLOTS.fridge.map(pick));
});

// 털기 움직임 (DESIGN-5). 칸마다 떨어지는 값과, 재료 수에 따라 달라지는 떨어지는 순서·시간이 시안과 같은지 본다
test("털기 값과 떨어지는 순서·시간이 시안과 같다", () => {
  const pick = ({ id, tx, ty, hop, spin, sc, k, du }) => ({ id, tx, ty, hop, spin, sc, k, du });
  assert.deepEqual(FREEZER_SLOTS.map(pick), demo.SLOTS.freezer.map(pick));
  assert.deepEqual(FRIDGE_SLOTS.map(pick), demo.SLOTS.fridge.map(pick));
  for (const count of [1, 4, 9, SAMPLE.length]) {
    const sample = SAMPLE.slice(0, count);
    const ours = layoutFridge(sample.map(([id, storageType, d, name]) => ({ ...row(id, storageType, d), name })), TODAY).pages[0];
    const theirs = demo.layoutFridge(sample.map(([id, storage, daysLeft, name, key]) => ({ id, name, key, storage, daysLeft })));
    const timing = pourTiming(ours);
    assert.deepEqual(timing.delays, theirs.items.map((item) => item.pour.delay), `재료 ${count}개`);
    assert.equal(timing.endAt, theirs.endAt, `재료 ${count}개`);
  }
});

test("털 재료가 없으면 기다리지 않는다", () => {
  assert.deepEqual(pourTiming([]), { delays: [], endAt: 0 });
});

test("꼬리표는 냉장고 목록과 같은 3일 기준(지남 포함)이고, 급한 순서대로 눈높이 왼쪽 칸부터 앉는다. 지난 재료는 따로 표시한다", () => {
  const layout = layoutFridge([row(1, "fridge", 10), row(2, "fridge", 3), row(3, "fridge", -2), row(4, "fridge", null), row(5, "fridge", 0)], TODAY);
  assert.deepEqual(layout.pages[0].map((item) => [item.id, item.slot.id, item.urgent, item.expired, item.daysLeft]), [
    [3, "A1", true, true, -2],
    [5, "A2", true, false, 0],
    [2, "A3", true, false, 3],
    [1, "A4", false, false, 10],
    [4, "B1", false, false, null],
  ]);
});

test("실온 재료는 장면에 없고, 한 장보다 많은 재료는 다음 장에 같은 순서로 이어진다", () => {
  const rows = [
    ...Array.from({ length: 5 }, (_, i) => row(100 + i, "freezer", i)),
    ...Array.from({ length: 15 }, (_, i) => row(200 + i, "fridge", 10 + i)),
    row(300, "room", 0),
  ];
  const layout = layoutFridge(rows, TODAY);
  assert.equal(layout.freezer, 5);
  assert.equal(layout.fridge, 15);
  assert.equal(layout.pages.length, 2);
  const ids = (page) => page.map((item) => [item.id, item.slot.id]);
  // 첫 장: 냉동은 남은 날 적은 순으로 3개, 냉장은 11개
  assert.deepEqual(ids(layout.pages[0]).slice(0, 3), [[100, "F1"], [101, "F2"], [102, "F3"]]);
  assert.equal(layout.pages[0].length, 3 + 11);
  // 둘째 장: 남은 냉동 2개와 냉장 4개가 첫 장과 같은 칸 순서로 앉는다
  assert.deepEqual(ids(layout.pages[1]), [[103, "F1"], [104, "F2"], [211, "A1"], [212, "A2"], [213, "A3"], [214, "A4"]]);
  assert.ok(layout.pages.flat().every((item) => item.storageType !== "room"));
});

test("장 수는 칸이 더 많이 필요한 쪽을 따른다", () => {
  const fridge = (n) => Array.from({ length: n }, (_, i) => row(400 + i, "fridge", 10 + i));
  const freezer = (n) => Array.from({ length: n }, (_, i) => row(500 + i, "freezer", 30 + i));
  assert.equal(layoutFridge([...fridge(11), ...freezer(3)], TODAY).pages.length, 1);
  assert.equal(layoutFridge(fridge(12), TODAY).pages.length, 2);
  assert.equal(layoutFridge(fridge(23), TODAY).pages.length, 3);
  // 냉장은 한 장이어도 냉동이 4개면 두 장. 둘째 장은 냉동 1개만 있다
  const freezerHeavy = layoutFridge([...fridge(2), ...freezer(4)], TODAY);
  assert.equal(freezerHeavy.pages.length, 2);
  assert.deepEqual(freezerHeavy.pages[1].map((item) => item.id), [503]);
});

test("재료가 없거나 실온 재료만 있으면 빈 장 하나", () => {
  assert.deepEqual(layoutFridge([], TODAY), { pages: [[]], fridge: 0, freezer: 0 });
  assert.deepEqual(layoutFridge([row(1, "room", 1)], TODAY), { pages: [[]], fridge: 0, freezer: 0 });
});

test("남은 날이 같으면 받은 순서(냉장고 목록 순서)를 지킨다", () => {
  const layout = layoutFridge([row(5, "fridge", 7), row(2, "fridge", 7), row(9, "fridge", 7)], TODAY);
  assert.deepEqual(layout.pages[0].map((item) => item.id), [5, 2, 9]);
});

test("실온 칸: 실온 재료만, 급한 재료부터 맨 위 선반 왼쪽에서 차례로 놓고, 16개가 넘으면 다음 장에 잇는다", () => {
  assert.deepEqual(layoutRoom([row(1, "fridge", 1), row(2, "freezer", 1)], TODAY), [[]]);
  const few = layoutRoom([row(1, "room", null), row(2, "room", 9), row(3, "room", 2), row(4, "fridge", 0), row(5, "room", -1)], TODAY);
  assert.deepEqual(few.map((page) => page.map((item) => [item.id, item.slot.id, item.urgent, item.expired])), [
    [[5, "A1", true, true], [3, "A2", true, false], [2, "A3", false, false], [1, "A4", false, false]],
  ]);
  const many = layoutRoom(Array.from({ length: 18 }, (_, i) => row(100 + i, "room", 10 + i)), TODAY);
  assert.deepEqual(many.map((page) => page.length), [16, 2]);
  assert.deepEqual(many[1].map((item) => [item.id, item.slot.id]), [[116, "A1"], [117, "A2"]]);
});

test("실온 칸 자리: 선반 4개 × 4칸을 위에서 아래로, 왼쪽에서 오른쪽으로 채운다", () => {
  assert.equal(ROOM_SLOTS.length, 16);
  for (const [i, slot] of ROOM_SLOTS.entries()) {
    const next = ROOM_SLOTS[i + 1];
    if (next) assert.ok(next.floor > slot.floor || (next.floor === slot.floor && next.cx > slot.cx), `${slot.id} 다음 ${next.id}`);
  }
  // 털면 가장 급한 넷이 맨 앞줄에 왼쪽부터 순서대로 온다
  const front = ROOM_SLOTS.slice(0, 4);
  assert.ok(ROOM_SLOTS.slice(4).every((slot) => front.every((f) => f.z > slot.z && f.floor + f.ty > slot.floor + slot.ty)));
  const landed = front.map(({ cx, tx }) => cx + tx);
  assert.deepEqual(landed, [...landed].sort((a, b) => a - b));
  // 아래 선반의 재료부터 하나씩 떨어진다
  assert.deepEqual(ROOM_SLOTS.map(({ k }) => k).sort((a, b) => a - b), Array.from({ length: 16 }, (_, i) => i));
  const byOrder = [...ROOM_SLOTS].sort((a, b) => a.k - b.k).map(({ floor }) => floor);
  assert.deepEqual(byOrder, [...byOrder].sort((a, b) => b - a));
  // 떨어진 자리는 화면 안이고 맨 아래 선반보다 내려가지 않는다. 시간은 시안과 같은 계산이다
  for (const { id, cx, floor, tx, ty, du } of ROOM_SLOTS) {
    assert.ok(cx + tx >= 36 && cx + tx <= 354, `${id} 가로`);
    assert.ok(floor + ty <= 651, `${id} 세로`);
    assert.equal(du, Math.round(700 + Math.abs(ty) / 2), `${id} 시간`);
  }
});

// 같은 재료 묶음 (시안 02-2, 같은 재료 묶음 규칙 3장)
test("같은 곳의 같은 재료는 아이콘 하나이고, 기한 지난 묶음만 따로 아이콘 하나로 모인다", () => {
  const egg = 7;
  const enoki = 5;
  const rows = [
    row(1, "fridge", -1, enoki),
    row(2, "fridge", 0, 4),
    row(3, "fridge", 1, egg, 4),
    row(4, "fridge", 4, enoki),
    row(5, "fridge", 7, enoki),
    row(6, "fridge", 9, egg, 6),
    row(7, "fridge", 16, egg, 5),
    row(8, "fridge", -3, enoki),
    row(9, "room", 2, egg, 10),
  ];
  const layout = layoutFridge(rows, TODAY);
  const icons = layout.pages[0].map((item) => [item.key, item.batches.map((b) => b.id), item.kinds, item.daysLeft, item.expired]);
  // 지남(가장 오래 지난 묶음의 날) → 오늘까지 → 남은 날 적은 순. 실온 달걀은 냉장고 안에 없다
  assert.deepEqual(icons, [
    ["fridge:5:expired", [8, 1], 2, -3, true],
    ["fridge:4", [2], 1, 0, false],
    ["fridge:7", [3, 6, 7], 3, 1, false],
    ["fridge:5", [4, 5], 2, 4, false],
  ]);
  // 아래 줄 수는 재료 종류 수다. 팽이버섯은 아이콘이 둘이어도 하나로 센다
  assert.equal(layout.fridge, 3);
  assert.equal(countRoomKinds(rows), 1);
  // 임박은 지나지 않은 아이콘 중 가장 가까운 묶음이 0~3일 남은 것: 두부, 냉장 달걀, 실온 달걀
  assert.equal(countExpiringGroups(rows, TODAY), 3);
  assert.equal(layoutRoom(rows, TODAY)[0][0].key, "room:7");
});

test("털기 완료 창의 수는 첫 장에서 빛나는 아이콘 수다. 개수 줄의 임박은 모든 장을 센다", () => {
  // 오늘까지인 냉동 재료 4종: 냉동 칸은 한 장에 3개라 넷째는 둘째 장에 앉는다. 털기는 첫 장만 보여 준다
  const rows = [1, 2, 3, 4].map((id) => row(id, "freezer", 0));
  const { pages } = layoutFridge(rows, TODAY);
  assert.deepEqual(pages.map((items) => items.length), [3, 1]);
  assert.equal(countUseFirst(pages[0]), 3);
  assert.equal(countExpiringGroups(rows, TODAY), 4);
  // 지난 아이콘은 꼬리표만 달고 빛나지 않는다
  assert.equal(countUseFirst(layoutFridge([row(1, "fridge", -1), row(2, "fridge", 2), row(3, "fridge", 5)], TODAY).pages[0]), 1);
});

test("묶음 순서는 소비기한 가까운 순이고 모르는 소비기한이 맨 뒤다. 모르는 소비기한도 한 가지로 센다", () => {
  const [group] = groupRows([row(1, "fridge", null, 3), row(2, "fridge", 5, 3), row(3, "fridge", 2, 3), row(4, "fridge", 2, 3, 300, "g")], TODAY);
  assert.deepEqual(group.batches.map((b) => b.id), [3, 4, 2, 1]);
  assert.equal(group.id, 3);
  assert.equal(group.kinds, 3);
});

test("냉장과 냉동의 같은 재료는 아이콘이 따로다", () => {
  const layout = layoutFridge([row(1, "fridge", 3, 9), row(2, "freezer", 30, 9)], TODAY);
  assert.deepEqual(layout.pages[0].map((item) => item.key), ["freezer:9", "fridge:9"]);
  assert.deepEqual([layout.fridge, layout.freezer], [1, 1]);
});

test("등록을 마치면 넣은 재료가 모두 실온일 때만 실온 칸으로 간다", () => {
  assert.equal(afterRegisterPath(["room"]), "/fridge/room?added=1");
  assert.equal(afterRegisterPath(["room", "room"]), "/fridge/room?added=1");
  assert.equal(afterRegisterPath(["room", "fridge"]), "/fridge?added=1");
  assert.equal(afterRegisterPath(["freezer", "room"]), "/fridge?added=1");
  assert.equal(afterRegisterPath([]), "/fridge?added=1");
  assert.equal(afterRegisterPath([null]), "/fridge?added=1");
});

test("방금 등록한 재료는 넣은 지 10분 안인 재료만 고른다", () => {
  const now = new Date("2026-12-16T03:00:00.000Z");
  const at = (minutesAgo) => new Date(now.getTime() - minutesAgo * 60_000).toISOString();
  const rows = [
    { id: 1, created_at: at(0) },
    { id: 2, created_at: at(9.9) },
    { id: 3, created_at: at(10) },
    { id: 4, created_at: at(10.1) },
    { id: 5, created_at: at(60 * 24) },
  ];
  assert.deepEqual([...recentItemIds(rows, now)], [1, 2, 3]);
  assert.deepEqual([...recentItemIds([], now)], []);
  // 이미 있는 묶음에 양을 더한 재료도 방금 등록한 것이다 (고친 때 updated_at)
  assert.deepEqual(
    [
      ...recentItemIds(
        [
          { id: 6, created_at: at(60 * 24), updated_at: at(1) },
          { id: 7, created_at: at(60 * 24), updated_at: at(30) },
        ],
        now,
      ),
    ],
    [6],
  );
});
