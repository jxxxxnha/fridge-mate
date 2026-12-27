import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

// 알림 시각, 시작 일수, 알림 종류별 켜기·끄기의 표기와 저장 (MY-2)
const webDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadModule(relativePath, mocks = {}) {
  const source = fs.readFileSync(path.join(webDir, "src", `${relativePath}.ts`), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  new Function("module", "exports", "require", js)(mod, mod.exports, (specifier) => {
    if (specifier in mocks) return mocks[specifier];
    throw new Error(`읽지 못하는 경로: ${specifier}`);
  });
  return mod.exports;
}

const settings = loadModule("lib/notification-settings");

test("시각 24개가 순서대로 있고 표기가 겹치지 않는다", () => {
  const labels = settings.NOTIFY_HOURS.map(settings.formatNotifyHour);
  assert.deepEqual(settings.NOTIFY_HOURS, [...Array(24).keys()]);
  assert.equal(new Set(labels).size, 24);
  assert.deepEqual([0, 1, 11, 12, 13, 17, 23].map((hour) => labels[hour]), [
    "밤 12시", "오전 1시", "오전 11시", "낮 12시", "오후 1시", "오후 5시", "오후 11시",
  ]);
});

test("시작 일수는 1일 전부터 10일 전까지다", () => {
  const labels = settings.NOTIFY_DAYS_BEFORE.map(settings.formatNotifyDaysBefore);
  assert.equal(labels.length, 10);
  assert.deepEqual([labels[0], labels[9]], ["1일 전", "10일 전"]);
});

// 저장 액션을 가짜 DB로 돌린다. updates에는 고친 값과 고른 행이 쌓인다
async function save(name, value, { userId = "A", row = { id: "A" }, error = null } = {}) {
  const updates = [];
  const revalidated = [];
  const actions = loadModule("app/(no-tabs)/my/notifications/actions", {
    "next/cache": { revalidatePath: (p) => revalidated.push(p) },
    "@supabase/supabase-js": { isAuthRetryableFetchError: () => false },
    "@/lib/notification-settings": settings,
    "@/lib/supabase/server": {
      createClient: async () => ({
        auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null }, error: null }) },
        from: (table) => ({
          update: (values) => ({
            eq: (column, id) => {
              updates.push({ table, values, [column]: id });
              return { select: () => ({ maybeSingle: async () => ({ data: row, error }) }) };
            },
          }),
        }),
      }),
    },
  });
  const originalError = console.error;
  console.error = () => {};
  try {
    return { result: await actions[name](...(Array.isArray(value) ? value : [value])), updates, revalidated };
  } finally {
    console.error = originalError;
  }
}

test("고른 칸 하나만 본인 행에 저장한다", async () => {
  const hour = await save("saveNotifyHour", 0);
  assert.deepEqual(hour.result, { status: "saved" });
  assert.deepEqual(hour.updates, [{ table: "profiles", values: { notify_hour: 0 }, id: "A" }]);
  assert.deepEqual(hour.revalidated, ["/my/notifications"]);
  const days = await save("saveNotifyDaysBefore", 10);
  assert.deepEqual(days.updates, [{ table: "profiles", values: { notify_days_before: 10 }, id: "A" }]);
});

test("범위 밖의 값은 DB에 보내지 않는다", async () => {
  for (const value of [-1, 24, 17.5, NaN, "17", null, undefined]) {
    const { result, updates } = await save("saveNotifyHour", value);
    assert.equal(result.status, "error", String(value));
    assert.deepEqual(updates, []);
  }
  for (const value of [0, 11, 2.5, "3", null]) {
    const { result, updates } = await save("saveNotifyDaysBefore", value);
    assert.equal(result.status, "error", String(value));
    assert.deepEqual(updates, []);
  }
});

test("로그인이 풀렸거나 고친 행이 없으면 저장 실패다", async () => {
  assert.deepEqual((await save("saveNotifyHour", 9, { userId: null })).result, {
    status: "error", message: "로그인 필요", needsLogin: true,
  });
  for (const options of [{ row: null }, { row: null, error: { code: "42501" } }]) {
    const { result, revalidated } = await save("saveNotifyHour", 9, options);
    assert.deepEqual(result, { status: "error", message: "저장 실패" });
    assert.deepEqual(revalidated, []);
  }
});

test("끼니별 시각 범위는 DB check와 같고 서로 겹치지 않는다", () => {
  assert.deepEqual(settings.MEAL_HOURS, {
    breakfast: [5, 6, 7, 8, 9, 10], lunch: [11, 12, 13, 14], dinner: [15, 16, 17, 18, 19, 20, 21],
  });
  assert.deepEqual(settings.MEALS.map((meal) => meal.label), ["아침", "점심", "저녁"]);
});

test("켜기·끄기와 끼니 시각은 고른 칸 하나만 저장한다", async () => {
  const off = await save("saveNotifySwitch", ["recipe_notify_enabled", false]);
  assert.deepEqual(off.result, { status: "saved" });
  assert.deepEqual(off.updates, [{ table: "profiles", values: { recipe_notify_enabled: false }, id: "A" }]);
  const meal = await save("saveNotifySwitch", ["breakfast_notify_enabled", true]);
  assert.deepEqual(meal.updates, [{ table: "profiles", values: { breakfast_notify_enabled: true }, id: "A" }]);
  const hour = await save("saveMealHour", ["dinner", 21]);
  assert.deepEqual(hour.updates, [{ table: "profiles", values: { dinner_notify_hour: 21 }, id: "A" }]);
});

test("다른 칸 이름, 참·거짓이 아닌 값, 끼니 범위 밖의 시각은 DB에 보내지 않는다", async () => {
  for (const args of [
    ["nickname", true], ["image_consent_at", false], ["notify_hour", true], ["__proto__", true],
    ["recipe_notify_enabled", "false"], ["recipe_notify_enabled", 0], ["recipe_notify_enabled", null],
  ]) {
    const { result, updates } = await save("saveNotifySwitch", args);
    assert.equal(result.status, "error", JSON.stringify(args));
    assert.deepEqual(updates, []);
  }
  for (const args of [
    ["breakfast", 11], ["lunch", 10], ["lunch", 15], ["dinner", 22], ["dinner", 17.5], ["dinner", "17"],
    ["supper", 18], ["toString", 18], ["__proto__", 18], [null, 12],
  ]) {
    const { result, updates } = await save("saveMealHour", args);
    assert.equal(result.status, "error", JSON.stringify(args));
    assert.deepEqual(updates, []);
  }
});
