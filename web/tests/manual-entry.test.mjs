// 직접 입력(ADD-2) 저장 규칙 확인. 실행: web 폴더에서 node --test "tests/*.test.mjs"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(__dirname, "../src");

// units.test.mjs와 같은 방식으로 TypeScript를 바로 읽는다.
// manual-entry.ts는 "@/lib/expiry"처럼 다른 파일을 불러와서, "@/"로 시작하는 경로는 src 아래에서 같이 읽는다.
const cache = new Map();
function loadTs(relativePath) {
  if (cache.has(relativePath)) return cache.get(relativePath).exports;
  const source = fs.readFileSync(path.join(srcDir, `${relativePath}.ts`), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  cache.set(relativePath, mod);
  const requireTs = (specifier) => {
    if (specifier.startsWith("@/")) return loadTs(specifier.slice(2));
    throw new Error(`이 테스트에서 읽지 못하는 경로: ${specifier}`);
  };
  new Function("module", "exports", "require", js)(mod, mod.exports, requireTs);
  return mod.exports;
}

const { buildInventoryDraft, previewExpiry, toStoredAmount, isValidDate } = loadTs("lib/manual-entry");

// supabase/seed-data/ingredients.csv의 대파 값 (냉장 7, 냉동 300, 실온 30)
const greenOnion = { shelf_life_fridge_days: 7, shelf_life_freezer_days: 300, shelf_life_room_days: 30 };
// 간장처럼 실온 값만 있는 재료
const soySauce = { shelf_life_fridge_days: null, shelf_life_freezer_days: null, shelf_life_room_days: 180 };

const TODAY = "2026-12-12";

const input = (overrides = {}) => ({
  quantity: "1",
  unit: "개",
  storageType: "fridge",
  purchasedAt: "2026-12-12",
  expiresAt: "",
  ...overrides,
});

test("소비기한을 비우면 산 날 + 보관 위치 기본 일수, 출처 estimated", () => {
  const result = buildInventoryDraft(input(), greenOnion, TODAY);
  assert.deepEqual(result, {
    ok: true,
    draft: {
      quantity: 1,
      unit: "개",
      storage_type: "fridge",
      purchased_at: "2026-12-12",
      expires_at: "2026-12-19",
      expires_source: "estimated",
    },
  });
});

test("보관 위치가 바뀌면 그 위치 기본값으로 계산한다", () => {
  const result = buildInventoryDraft(input({ storageType: "freezer" }), greenOnion, TODAY);
  assert.equal(result.draft.expires_at, "2027-10-08");
  assert.equal(result.draft.expires_source, "estimated");
});

test("소비기한을 넣으면 그 날짜, 출처 user", () => {
  const result = buildInventoryDraft(input({ expiresAt: "2026-12-25" }), greenOnion, TODAY);
  assert.equal(result.draft.expires_at, "2026-12-25");
  assert.equal(result.draft.expires_source, "user");
});

test("그 위치 기본값이 없으면 날짜와 출처 모두 null", () => {
  const result = buildInventoryDraft(input({ storageType: "fridge" }), soySauce, TODAY);
  assert.equal(result.draft.expires_at, null);
  assert.equal(result.draft.expires_source, null);
});

test("산 날을 비우면 null로 저장하고, 소비기한은 오늘 기준으로 계산한다", () => {
  const result = buildInventoryDraft(input({ purchasedAt: "" }), greenOnion, TODAY);
  assert.equal(result.draft.purchased_at, null);
  assert.equal(result.draft.expires_at, "2026-12-19");
  assert.equal(result.draft.expires_source, "estimated");
});

test("2kg은 2000g, 1.5L는 1500ml로 저장한다", () => {
  assert.deepEqual(
    pick(buildInventoryDraft(input({ quantity: "2", unit: "kg" }), greenOnion, TODAY)),
    { quantity: 2000, unit: "g" },
  );
  assert.deepEqual(
    pick(buildInventoryDraft(input({ quantity: "1.5", unit: "L" }), greenOnion, TODAY)),
    { quantity: 1500, unit: "ml" },
  );
});

test("소수 오차를 남기지 않는다 (1.1kg → 1100g)", () => {
  assert.deepEqual(toStoredAmount(1.1, "kg"), { quantity: 1100, unit: "g" });
});

test("kg·L 말고는 받은 단위 그대로 둔다", () => {
  assert.deepEqual(pick(buildInventoryDraft(input({ quantity: "2", unit: "팩" }), greenOnion, TODAY)), {
    quantity: 2,
    unit: "팩",
  });
  assert.deepEqual(pick(buildInventoryDraft(input({ quantity: "0.5", unit: "g" }), greenOnion, TODAY)), {
    quantity: 0.5,
    unit: "g",
  });
});

test("수량을 비우면 null로 저장하고 단위는 남긴다", () => {
  assert.deepEqual(pick(buildInventoryDraft(input({ quantity: "", unit: "g" }), greenOnion, TODAY)), {
    quantity: null,
    unit: "g",
  });
  assert.equal(buildInventoryDraft(input({ quantity: "  " }), greenOnion, TODAY).draft.quantity, null);
  // kg·L는 수량이 없어도 g·ml로 바꿔 저장한다
  assert.deepEqual(pick(buildInventoryDraft(input({ quantity: "", unit: "kg" }), greenOnion, TODAY)), {
    quantity: null,
    unit: "g",
  });
  // 단위와 보관 위치는 수량이 없어도 꼭 넣는다
  assert.deepEqual(buildInventoryDraft(input({ quantity: "", unit: "", storageType: "" }), greenOnion, TODAY).errors, {
    unit: "단위 목록에 없음",
    storageType: "보관 위치 오류",
  });
});

test("수량이 숫자가 아니거나 0 이하면 저장하지 않고 이유를 준다", () => {
  assert.deepEqual(buildInventoryDraft(input({ quantity: "abc" }), greenOnion, TODAY).errors, {
    quantity: "숫자가 아님",
  });
  assert.deepEqual(buildInventoryDraft(input({ quantity: "0" }), greenOnion, TODAY).errors, {
    quantity: "0보다 커야 함",
  });
  assert.deepEqual(buildInventoryDraft(input({ quantity: "-1" }), greenOnion, TODAY).errors, {
    quantity: "0보다 커야 함",
  });
  assert.deepEqual(buildInventoryDraft(input({ quantity: "Infinity" }), greenOnion, TODAY).errors, {
    quantity: "숫자가 아님",
  });
});

test("단위·보관 위치는 정해진 값만 받는다", () => {
  assert.deepEqual(buildInventoryDraft(input({ unit: "근" }), greenOnion, TODAY).errors, {
    unit: "단위 목록에 없음",
  });
  assert.deepEqual(buildInventoryDraft(input({ storageType: "냉장" }), greenOnion, TODAY).errors, {
    storageType: "보관 위치 오류",
  });
});

test("날짜는 YYYY-MM-DD 모양의 있는 날짜만 받는다", () => {
  assert.deepEqual(buildInventoryDraft(input({ purchasedAt: "2026/12/12" }), greenOnion, TODAY).errors, {
    purchasedAt: "날짜 형식 오류",
  });
  assert.deepEqual(buildInventoryDraft(input({ expiresAt: "2026-02-30" }), greenOnion, TODAY).errors, {
    expiresAt: "날짜 형식 오류",
  });
  assert.equal(isValidDate("2028-02-29"), true);
  assert.equal(isValidDate("2027-02-29"), false);
});

test("틀린 칸이 여러 개면 모두 알려 준다", () => {
  const result = buildInventoryDraft(input({ quantity: "0", unit: "근", expiresAt: "x" }), greenOnion, TODAY);
  assert.deepEqual(result.errors, {
    quantity: "0보다 커야 함",
    unit: "단위 목록에 없음",
    expiresAt: "날짜 형식 오류",
  });
});

test("미리 보기: 보관 위치를 바꾸면 날짜가 따라 바뀌고, 기본값이 없으면 null", () => {
  assert.equal(previewExpiry("2026-12-12", "fridge", greenOnion, TODAY), "2026-12-19");
  assert.equal(previewExpiry("2026-12-12", "room", greenOnion, TODAY), "2027-01-11");
  assert.equal(previewExpiry("2026-12-12", "fridge", soySauce, TODAY), null);
});

test("미리 보기: 산 날이 틀린 모양이면 오류 없이 null", () => {
  assert.equal(previewExpiry("2026-13-01", "fridge", greenOnion, TODAY), null);
});

test("수량은 보통 숫자 모양만 받는다 (1e3, 0x10, 0b11, 쉼표, 공백 섞임 거절)", () => {
  for (const quantity of ["1e3", "0x10", "0b11", "1,5", "1 000", ".5", "5.", "+1", "１"]) {
    assert.deepEqual(
      buildInventoryDraft(input({ quantity }), greenOnion, TODAY).errors,
      { quantity: "숫자가 아님" },
      quantity,
    );
  }
  // 앞뒤 공백은 지우고 받는다
  assert.equal(buildInventoryDraft(input({ quantity: " 2 " }), greenOnion, TODAY).draft.quantity, 2);
});

test("수량 상한을 넘으면 거절한다 (1e308kg처럼 계산이 넘치는 값도 막는다)", () => {
  assert.deepEqual(buildInventoryDraft(input({ quantity: "100001" }), greenOnion, TODAY).errors, {
    quantity: "100000 이하여야 함",
  });
  assert.equal(buildInventoryDraft(input({ quantity: "100000", unit: "kg" }), greenOnion, TODAY).draft.quantity, 100000000);
  assert.deepEqual(
    buildInventoryDraft(input({ quantity: "9".repeat(400), unit: "kg" }), greenOnion, TODAY).errors,
    { quantity: "100000 이하여야 함" },
  );
});

test("바꾼 뒤 0이 되는 수량은 거절한다 (0.0000004kg)", () => {
  assert.deepEqual(
    buildInventoryDraft(input({ quantity: "0.0000004", unit: "kg" }), greenOnion, TODAY).errors,
    { quantity: "너무 작음" },
  );
});

test("산 날은 오늘보다 늦을 수 없고, 날짜는 2000~2099년만 받는다", () => {
  assert.deepEqual(buildInventoryDraft(input({ purchasedAt: "2026-12-13" }), greenOnion, TODAY).errors, {
    purchasedAt: "오늘보다 늦음",
  });
  assert.equal(buildInventoryDraft(input({ purchasedAt: TODAY }), greenOnion, TODAY).ok, true);
  assert.deepEqual(buildInventoryDraft(input({ purchasedAt: "1999-12-31" }), greenOnion, TODAY).errors, {
    purchasedAt: "날짜 범위 밖",
  });
  assert.deepEqual(buildInventoryDraft(input({ expiresAt: "9999-12-31" }), greenOnion, TODAY).errors, {
    expiresAt: "날짜 범위 밖",
  });
});

test("소비기한이 산 날보다 빠르면 거절한다", () => {
  assert.deepEqual(
    buildInventoryDraft(input({ purchasedAt: "2026-12-10", expiresAt: "2026-12-09" }), greenOnion, TODAY).errors,
    { expiresAt: "산 날보다 빠름" },
  );
  // 같은 날은 받는다
  assert.equal(
    buildInventoryDraft(input({ purchasedAt: "2026-12-10", expiresAt: "2026-12-10" }), greenOnion, TODAY).ok,
    true,
  );
});

test("미리 보기: 산 날이 오늘보다 늦거나 범위 밖이면 null (9999년 넘침 방지)", () => {
  assert.equal(previewExpiry("9999-12-31", "freezer", greenOnion, TODAY), null);
  assert.equal(previewExpiry("2026-12-13", "fridge", greenOnion, TODAY), null);
  assert.equal(previewExpiry("", "fridge", greenOnion, TODAY), "2026-12-19");
});

function pick(result) {
  assert.equal(result.ok, true);
  return { quantity: result.draft.quantity, unit: result.draft.unit };
}
