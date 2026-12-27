import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const source = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),
  "../src/app/(tabs)/recipes/notification-click-log.tsx"), "utf8");
const NID = "00000000-0000-4000-8000-000000000001";
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

test("알림 진입은 같은 방문에서 한 번만 기록하고 새 방문에서는 다시 기록한다", async () => {
  let state = {};
  const requests = [];
  const effects = [];
  const mod = { exports: {} };
  new Function("module", "exports", "require", "window", "fetch", js)(
    mod, mod.exports,
    () => ({ useRef: () => ({ current: false }), useEffect: (effect) => effects.push(effect) }),
    { history: { get state() { return state; }, replaceState(next) { state = next; } } },
    async (...args) => { requests.push(args); return { ok: true }; },
  );

  mod.exports.NotificationClickLog({ notificationId: NID });
  effects.pop()();
  mod.exports.NotificationClickLog({ notificationId: NID });
  effects.pop()();
  assert.equal(requests.length, 1);
  assert.deepEqual(JSON.parse(requests[0][1].body), { event_name: "notification_clicked", properties: { notification_id: NID } });

  await new Promise((resolve) => setImmediate(resolve));
  state = {};
  mod.exports.NotificationClickLog({ notificationId: NID });
  effects.pop()();
  assert.equal(requests.length, 2);
  await new Promise((resolve) => setImmediate(resolve));
});

test("알림 기록 실패 후에는 같은 방문에서 다시 시도한다", async () => {
  let state = {};
  let requests = 0;
  const effects = [];
  const mod = { exports: {} };
  new Function("module", "exports", "require", "window", "fetch", js)(
    mod, mod.exports,
    () => ({ useEffect: (effect) => effects.push(effect) }),
    { history: { get state() { return state; }, replaceState(next) { state = next; } } },
    async () => ({ ok: ++requests > 1, status: 503 }),
  );
  const originalError = console.error;
  console.error = () => {};
  try {
    mod.exports.NotificationClickLog({ notificationId: NID });
    effects.pop()();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(state.notificationClicked, undefined);
    mod.exports.NotificationClickLog({ notificationId: NID });
    effects.pop()();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(requests, 2);
    assert.equal(state.notificationClicked, true);
  } finally {
    console.error = originalError;
  }
});

test("기록을 보내는 동안 다른 목록으로 옮겨도 처음 방문에 표시가 남아 돌아왔을 때 다시 기록하지 않는다", async () => {
  const entries = [{}, {}];
  let current = 0;
  let requests = 0;
  let respond;
  const effects = [];
  const mod = { exports: {} };
  new Function("module", "exports", "require", "window", "fetch", js)(
    mod, mod.exports,
    () => ({ useEffect: (effect) => effects.push(effect) }),
    { history: { get state() { return entries[current]; }, replaceState(next) { entries[current] = next; } } },
    () => { requests += 1; return new Promise((resolve) => { respond = resolve; }); },
  );
  mod.exports.NotificationClickLog({ notificationId: NID });
  effects.pop()();
  // 응답이 오기 전에 SNS 필터를 눌러 새 방문 기록 항목으로 옮긴다
  current = 1;
  respond({ ok: true });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(entries[1], {});

  current = 0;
  mod.exports.NotificationClickLog({ notificationId: NID });
  effects.pop()();
  assert.equal(requests, 1);
});

test("다른 목록으로 옮긴 뒤 기록에 실패하면 돌아왔을 때 다시 보낸다", async () => {
  const entries = [{}, {}];
  let current = 0;
  const responses = [];
  const effects = [];
  const mod = { exports: {} };
  new Function("module", "exports", "require", "window", "fetch", js)(
    mod, mod.exports,
    () => ({ useEffect: (effect) => effects.push(effect) }),
    { history: { get state() { return entries[current]; }, replaceState(next) { entries[current] = next; } } },
    () => new Promise((resolve) => { responses.push(resolve); }),
  );
  const visit = () => { mod.exports.NotificationClickLog({ notificationId: NID }); effects.pop()(); };
  const originalError = console.error;
  console.error = () => {};
  try {
    visit();
    current = 1;
    responses[0]({ ok: false, status: 503 });
    await new Promise((resolve) => setImmediate(resolve));

    current = 0;
    visit();
    assert.equal(responses.length, 2);
    responses[1]({ ok: true });
    await new Promise((resolve) => setImmediate(resolve));
    visit();
    assert.equal(responses.length, 2);
  } finally {
    console.error = originalError;
  }
});

test("번호 없는 알림으로 들어오면 알림 번호를 null로 보낸다", async () => {
  const requests = [];
  const effects = [];
  const mod = { exports: {} };
  new Function("module", "exports", "require", "window", "fetch", js)(
    mod, mod.exports,
    () => ({ useEffect: (effect) => effects.push(effect) }),
    { history: { state: {}, replaceState() {} } },
    async (...args) => { requests.push(args); return { ok: true }; },
  );
  mod.exports.NotificationClickLog({ notificationId: null });
  effects.pop()();
  assert.deepEqual(JSON.parse(requests[0][1].body), { event_name: "notification_clicked", properties: { notification_id: null } });
  await new Promise((resolve) => setImmediate(resolve));
});
