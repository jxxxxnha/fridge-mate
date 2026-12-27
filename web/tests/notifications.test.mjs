import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/lib");
const cache = new Map();
function load(name) {
  if (cache.has(name)) return cache.get(name);
  const source = fs.readFileSync(path.join(root, `${name}.ts`), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  cache.set(name, mod.exports);
  new Function("require", "module", "exports", js)((specifier) => {
    if (!specifier.startsWith(".")) throw new Error(`unexpected import: ${specifier}`);
    return load(path.normalize(path.join(path.dirname(name), specifier)));
  }, mod, mod.exports);
  return mod.exports;
}

const { calculateNotification } = load("notifications/calculate");
const profile = { id: "user-a", notify_hour: 17, notify_days_before: 5, expiry_notify_enabled: true };
const now = new Date("2026-12-19T08:00:00Z"); // 한국 12월 19일 17시
const item = (id, days, overrides = {}) => ({
  id, user_id: "user-a", ingredient_id: id, name: `재료${id}`,
  expires_at: new Date(Date.UTC(2026, 11, 19 + days)).toISOString().slice(0, 10),
  status: "active", ...overrides,
});

test("소비기한 가까운 순서로 두 개를 쓰고 나머지 수와 전체 재료 주소를 만든다", () => {
  const result = calculateNotification(profile, [
    item(3, 5, { name: "달걀" }), item(2, 0, { name: "우유" }), item(1, 2, { name: "두부" }),
  ], now);
  assert.deepEqual(result, {
    userId: "user-a",
    itemCount: 3,
    payload: {
      title: "소비기한 알림",
      body: "우유 오늘까지, 두부 2일 남음 외 1개",
      url: "/recipes?ingredients=2,1,3&from=notification",
    },
  });
});

test("다른 사용자, 지남, 종료, 기한 없음과 설정 일수 밖의 재료를 제외한다", () => {
  const result = calculateNotification(profile, [
    item(1, 1), item(2, 0, { user_id: "user-b" }), item(3, -1),
    item(4, 2, { status: "consumed" }), item(5, 2, { status: "discarded" }),
    item(6, 2, { expires_at: null }), item(7, 6),
  ], now);
  assert.equal(result?.payload.body, "재료1 1일 남음");
  assert.equal(result?.payload.url, "/recipes?ingredients=1&from=notification");
});

test("한국 시각의 날짜와 알림 시각을 따른다", () => {
  assert.equal(calculateNotification(profile, [item(1, 0)], new Date("2026-12-18T17:00:00Z")), null);
  assert.equal(calculateNotification(profile, [item(1, 0)], new Date("2026-12-19T07:59:59Z")), null);
  assert.equal(calculateNotification(profile, [item(1, 0)], now)?.payload.body, "재료1 오늘까지");
  assert.equal(calculateNotification(
    { ...profile, notify_hour: 0 }, [item(1, 0)], new Date("2026-12-18T15:00:00Z"),
  )?.payload.body, "재료1 오늘까지");
});

test("같은 재료의 여러 재고 행은 가장 가까운 한 건만 본문과 개수에 센다", () => {
  const result = calculateNotification(profile, [
    item(3, 2, { name: "파" }), item(2, 1, { ingredient_id: 1, name: "양파" }),
    item(1, 0, { ingredient_id: 1, name: "양파" }), item(4, 3, { name: "우유" }),
  ], now);
  assert.equal(result?.payload.body, "양파 오늘까지, 파 2일 남음 외 1개");
  assert.equal(result?.payload.url, "/recipes?ingredients=1,3,4&from=notification");
});

test("소비기한이 같으면 서로 다른 재료를 이름순으로 보여 준다", () => {
  const result = calculateNotification(profile, [
    item(3, 1, { name: "파" }), item(2, 1, { name: "양파" }),
  ], now);
  assert.equal(result?.payload.body, "양파 1일 남음, 파 1일 남음");
  assert.equal(result?.payload.url, "/recipes?ingredients=2,3&from=notification");
});

test("DB 조회는 구독이 있는 계정만 고르고 재고 조회를 계정별로 제한한다", async () => {
  const source = fs.readFileSync(path.join(root, "notifications/query.ts"), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  const queried = [];
  const rows = {
    profiles: [{ ...profile }, { ...profile, id: "user-b" }, { ...profile, id: "user-c" }],
    push_subscriptions: [
      { id: 1, user_id: "user-a" }, { id: 2, user_id: "user-b" },
    ],
    inventory: [
      { ...item(1, 0), ingredients: { name: "우유" } },
      { ...item(2, 1, { user_id: "user-b" }), ingredients: { name: "두부" } },
      { ...item(3, 0, { user_id: "user-c" }), ingredients: { name: "달걀" } },
    ],
  };
  const client = { from(table) {
    const filters = [];
    const query = {
      select() { return query; },
      eq(column, value) { filters.push([column, value]); return query; },
      or(expression) {
        const match = /^last_notified_on\.is\.null,last_notified_on\.neq\.(\d{4}-\d{2}-\d{2})$/.exec(expression);
        assert.ok(match, `예상하지 못한 마지막 발송일 조건: ${expression}`);
        filters.push(["last_notified_on_ne", match[1]]);
        return query;
      },
      not() { return query; },
      order() { return query; },
      limit() { return query; },
      range() { return query; },
      then(resolve) {
        queried.push({ table, filters: [...filters] });
        const data = rows[table].filter((row) => filters.every(([key, value]) =>
          key === "last_notified_on_ne" ? row.last_notified_on !== value : row[key] === value));
        return Promise.resolve(resolve({ data, count: data.length, error: null }));
      },
    };
    return query;
  } };
  const fetchAllRows = async (page) => {
    const result = await page(0, 999);
    return { data: result.data, error: result.error };
  };
  new Function("require", "module", "exports", js)((specifier) => {
    if (specifier === "server-only") return {};
    if (specifier === "../supabase/admin") return { createAdminClient: () => client };
    if (specifier === "../expiry") return { getTodayKST: load("expiry").getTodayKST };
    if (specifier === "../supabase/fetch-all-rows") return { fetchAllRows };
    if (specifier === "./calculate") return { calculateNotification };
    throw new Error(`unexpected import: ${specifier}`);
  }, mod, mod.exports);

  const result = await mod.exports.getDueNotifications(now);
  assert.equal(result.length, 2);
  assert.equal(result[0].userId, "user-a");
  assert.equal(result[0].payload.body, "우유 오늘까지");
  assert.equal(result[1].userId, "user-b");
  assert.equal(result[1].payload.body, "두부 1일 남음");
  assert.equal(result[1].payload.url, "/recipes?ingredients=2&from=notification");
  assert.deepEqual(queried.filter((entry) => entry.table === "inventory").map((entry) => entry.filters), [
    [["user_id", "user-a"], ["status", "active"]],
    [["user_id", "user-b"], ["status", "active"]],
  ]);
  // 소비기한 알림을 끈 계정은 고르지 않는다
  rows.profiles[1].expiry_notify_enabled = false;
  assert.deepEqual((await mod.exports.getDueNotifications(now)).map((entry) => entry.userId), ["user-a"]);
  rows.profiles[1].expiry_notify_enabled = true;
  rows.profiles[0].last_notified_on = "2026-12-19";
  assert.deepEqual((await mod.exports.getDueNotifications(now)).map((entry) => entry.userId), ["user-b"]);
  rows.profiles[0].notify_hour = 18;
  assert.deepEqual((await mod.exports.getDueNotifications(new Date("2026-12-19T09:00:00Z")))
    .map((entry) => entry.userId), []);
  rows.inventory[0].expires_at = "2026-12-21";
  assert.deepEqual((await mod.exports.getDueNotifications(new Date("2026-12-20T09:00:00Z")))
    .map((entry) => entry.userId), ["user-a"]);
});

test("한 계정의 재고 조회가 실패해도 다른 계정의 알림을 돌려준다", async () => {
  const source = fs.readFileSync(path.join(root, "notifications/query.ts"), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  const profiles = [profile, { ...profile, id: "user-b" }, { ...profile, id: "user-c" }];
  const client = { from(table) {
    const filters = [];
    const query = {
      select() { return query; },
      eq(column, value) { filters.push([column, value]); return query; },
      or() { return query; },
      not() { return query; },
      order() { return query; },
      limit() { return query; },
      range() { return query; },
      then(resolve) {
        const userId = filters.find(([column]) => column === "user_id")?.[1];
        if (table === "inventory" && userId === "user-b") {
          return Promise.resolve(resolve({ data: null, error: new Error("user-b private detail") }));
        }
        const data = table === "profiles" ? profiles : table === "push_subscriptions"
          ? [{ id: 1 }] : [{ ...item(userId === "user-a" ? 1 : 3, 0, { user_id: userId }),
            ingredients: { name: userId === "user-a" ? "우유" : "두부" } }];
        return Promise.resolve(resolve({ data, count: data.length, error: null }));
      },
    };
    return query;
  } };
  const fetchAllRows = async (page) => {
    const result = await page(0, 999);
    return { data: result.data, error: result.error };
  };
  new Function("require", "module", "exports", js)((specifier) => {
    if (specifier === "server-only") return {};
    if (specifier === "../supabase/admin") return { createAdminClient: () => client };
    if (specifier === "../expiry") return { getTodayKST: () => "2026-12-20" };
    if (specifier === "../supabase/fetch-all-rows") return { fetchAllRows };
    if (specifier === "./calculate") return { calculateNotification };
    throw new Error(`unexpected import: ${specifier}`);
  }, mod, mod.exports);

  const logs = [];
  const originalError = console.error;
  console.error = (...parts) => logs.push(parts.join(" "));
  try {
    const result = await mod.exports.getDueNotifications(now);
    assert.deepEqual(result.map((entry) => entry.userId), ["user-a", "user-c"]);
    assert.equal(logs.length, 1);
    assert.ok(!logs[0].includes("user-b"));
  } finally {
    console.error = originalError;
  }
});
