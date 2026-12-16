import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const source = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),
  "../src/app/(tabs)/recipes/notification-click-log.tsx"), "utf8");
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

  mod.exports.NotificationClickLog();
  effects.pop()();
  mod.exports.NotificationClickLog();
  effects.pop()();
  assert.equal(requests.length, 1);
  assert.deepEqual(JSON.parse(requests[0][1].body), { event_name: "notification_clicked", properties: {} });

  state = {};
  mod.exports.NotificationClickLog();
  effects.pop()();
  assert.equal(requests.length, 2);
});
