import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

// 다 먹음·버림 되돌리기 (FRIDGE-3). 다른 탭에서 이미 되돌린 재료를 다시 되돌릴 때
const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src");
const supabaseJs = createRequire(import.meta.url)("@supabase/supabase-js");

function loadModule(relativePath, mocks) {
  const source = fs.readFileSync(path.join(srcDir, `${relativePath}.ts`), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  new Function("module", "exports", "require", js)(mod, mod.exports, (specifier) => {
    if (specifier === "@supabase/supabase-js") return supabaseJs;
    if (specifier in mocks) return mocks[specifier];
    throw new Error(`읽지 못하는 경로: ${specifier}`);
  });
  return mod.exports;
}

const USER = "user-a";

// inventory 표 하나만 흉내 낸다. update는 조건에 맞는 행을 고치고 고친 행을 돌려준다
function clientFor(rows) {
  return {
    auth: { getUser: async () => ({ data: { user: { id: USER } }, error: null }) },
    from(table) {
      assert.equal(table, "inventory");
      const filters = [];
      let patch = null;
      const matched = () => rows.filter((row) => filters.every(([column, value]) => row[column] === value));
      const query = {
        update(values) { patch = values; return query; },
        select() { return query; },
        eq(column, value) { filters.push([column, value]); return query; },
        maybeSingle() {
          return Promise.resolve({ data: matched()[0] ?? null, error: null });
        },
        then(resolve, reject) {
          const hit = matched();
          if (patch) for (const row of hit) Object.assign(row, patch);
          return Promise.resolve({ data: hit.map((row) => ({ id: row.id, ingredients: { name: "대파" } })), error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
}

function load(rows) {
  const revalidated = [];
  const events = [];
  const actions = loadModule("lib/inventory-status-actions", {
    "next/cache": { revalidatePath: (...args) => revalidated.push(args.join(" ")) },
    "next/server": { after: (callback) => callback() },
    "@/lib/event-log": { recordEvent: async (event) => { events.push(event); return "recorded"; } },
    "@/lib/supabase/server": { createClient: async () => clientFor(rows) },
  });
  return { ...actions, revalidated, events };
}

test("버린 재료를 되돌리면 있음으로 돌아온다", async () => {
  const rows = [{ id: 1, user_id: USER, status: "discarded", finished_at: "2026-12-14T00:00:00Z" }];
  const { restoreInventoryItem } = load(rows);
  assert.deepEqual(await restoreInventoryItem(1, "discarded"), { ok: true });
  assert.equal(rows[0].status, "active");
  assert.equal(rows[0].finished_at, null);
});

test("다른 탭에서 이미 되돌렸으면 성공으로 본다", async () => {
  const rows = [{ id: 1, user_id: USER, status: "active", finished_at: null }];
  const { restoreInventoryItem, revalidated } = load(rows);
  assert.deepEqual(await restoreInventoryItem(1, "discarded"), { ok: true });
  // 냉장고 안 장면(/fridge)과 목록(/fridge/list)을 같이 새로 그린다
  assert.ok(revalidated.includes("/fridge layout"));
  // 홈 메모의 임박 재료도 다시 그린다 (HOME-1, DESIGN-4)
  assert.ok(revalidated.includes("/home"));
  // 마이페이지의 소비 기록 캘린더와 냉털 성공도 다시 그린다
  assert.ok(revalidated.includes("/my"));
});

test("다 먹음·버림이 성공하면 마이페이지의 소비 기록도 다시 그린다", async () => {
  const rows = [{ id: 1, user_id: USER, status: "active", finished_at: null }];
  const { finishInventoryItem, revalidated } = load(rows);
  assert.equal((await finishInventoryItem(1, "consumed")).ok, true);
  assert.ok(revalidated.includes("/my"));
});

test("다른 상태로 바뀌었으면 다시 시도하지 않게 찾을 수 없음으로 알린다", async () => {
  // 버림으로 처리한 뒤 다른 탭에서 되돌리고 다 먹음으로 다시 처리했다
  const rows = [{ id: 1, user_id: USER, status: "consumed", finished_at: "2026-12-14T00:00:00Z" }];
  const { restoreInventoryItem } = load(rows);
  assert.deepEqual(await restoreInventoryItem(1, "discarded"), {
    ok: false,
    message: "찾을 수 없음",
    notFound: true,
  });
  assert.equal(rows[0].status, "consumed");
});

test("남의 재료는 이미 되돌린 것으로 보지 않는다", async () => {
  const rows = [{ id: 1, user_id: "user-b", status: "active", finished_at: null }];
  const { restoreInventoryItem } = load(rows);
  const result = await restoreInventoryItem(1, "discarded");
  assert.equal(result.ok, false);
  assert.equal(result.notFound, true);
});

test("다 먹음·버림과 되돌리기는 성공했을 때 한 번씩 기록한다 (LOG-3)", async () => {
  const rows = [
    { id: 1, user_id: USER, status: "active", finished_at: null },
    { id: 2, user_id: USER, status: "active", finished_at: null },
  ];
  const { finishInventoryItem, restoreInventoryItem, events } = load(rows);
  assert.equal((await finishInventoryItem(1, "consumed")).ok, true);
  assert.equal((await finishInventoryItem(2, "discarded")).ok, true);
  // 이미 처리한 재료와 없는 재료
  assert.equal((await finishInventoryItem(1, "consumed")).ok, false);
  assert.equal((await finishInventoryItem(999, "discarded")).ok, false);
  assert.equal((await restoreInventoryItem(2, "discarded")).ok, true);
  // 다른 탭에서 이미 되돌렸으면 성공이지만 다시 기록하지 않는다. 상태가 다르면 되돌리지 않는다
  assert.equal((await restoreInventoryItem(2, "discarded")).ok, true);
  assert.equal((await restoreInventoryItem(1, "discarded")).ok, false);
  assert.deepEqual(events, [
    { event_name: "inventory_consumed", properties: { inventory_id: 1 } },
    { event_name: "inventory_discarded", properties: { inventory_id: 2 } },
    { event_name: "inventory_restored", properties: { inventory_id: 2, previous_status: "discarded" } },
  ]);
});
