// 재료 상세에서 고친 값을 저장할 값으로 바꾸는 규칙 (web/src/lib/inventory-edit.ts)

import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

const load = createLoader();
const { buildInventoryUpdate, changeQuantityUnit, toQuantityText } = load("lib/inventory-edit");

const shelfLife = { shelf_life_fridge_days: 7, shelf_life_freezer_days: 300, shelf_life_room_days: null };
const current = {
  storage_type: "fridge", purchased_at: "2026-12-20", created_at: "2026-12-20T00:00:00Z",
  expires_at: "2026-12-27", expires_source: "estimated",
};
const edit = (overrides = {}) =>
  buildInventoryUpdate(current, { quantity: "", unit: "g", storageType: "fridge", expiresAt: null, ...overrides }, shelfLife);

test("수량을 비우면 null로 저장하고 단위는 남긴다", () => {
  const result = edit();
  assert.equal(result.ok, true);
  assert.equal(result.update.quantity, null);
  assert.equal(result.update.unit, "g");
  assert.equal(edit({ quantity: "  " }).update.quantity, null);
  // kg·L는 수량이 없어도 g·ml로 바꿔 저장한다
  assert.deepEqual([edit({ unit: "kg" }).update.quantity, edit({ unit: "kg" }).update.unit], [null, "g"]);
});

test("빈 수량에 2를 넣으면 2로 저장한다", () => {
  assert.equal(edit({ quantity: "2" }).update.quantity, 2);
});

test("수량이 비어 있어도 보관 위치와 소비기한을 고친다", () => {
  const moved = edit({ storageType: "freezer" }).update;
  assert.deepEqual([moved.quantity, moved.storage_type, moved.expires_at], [null, "freezer", "2027-10-16"]);
  const dated = edit({ expiresAt: "2026-12-30" }).update;
  assert.deepEqual([dated.quantity, dated.expires_at, dated.expires_source], [null, "2026-12-30", "user"]);
});

test("수량에 0, 음수, 글자를 넣거나 단위를 틀리면 막는다", () => {
  assert.deepEqual(edit({ quantity: "0" }).errors, { quantity: "0보다 커야 함" });
  assert.deepEqual(edit({ quantity: "-1" }).errors, { quantity: "0보다 커야 함" });
  assert.deepEqual(edit({ quantity: "두 개" }).errors, { quantity: "숫자가 아님" });
  // 화면은 친 글자를 이 함수로 거른 뒤 보낸다. 글자만 쳤는데 빈칸이 되면 원래 수량이 지워진 채 저장된다
  for (const typed of ["조금", "두 개", "-", "."]) {
    assert.deepEqual(edit({ quantity: toQuantityText(typed) }).errors, { quantity: "숫자가 아님" }, typed);
  }
  assert.deepEqual(edit({ quantity: "0.0000004", unit: "kg" }).errors, { quantity: "너무 작음" });
  assert.deepEqual(edit({ unit: "근" }).errors, { unit: "단위 목록에 없음" });
});

test("수량이 빈 채로 단위를 바꿔도 칸은 비어 있다", () => {
  const typed = { quantity: "", unit: "g" };
  for (const unit of ["kg", "모", "팩"]) {
    assert.equal(changeQuantityUnit("", typed, unit, [{ unit: "모", amount: 300, base_unit: "g" }]).quantity, "");
  }
});
