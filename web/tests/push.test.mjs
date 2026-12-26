import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import * as webPush from "web-push";
import { fileURLToPath } from "node:url";
import { createLocks } from "./fake-locks.mjs";

// 알림 기기 검사, 보내기 결과, 서비스 워커의 알림 처리 (NOTI-3)
const webDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadModule(relativePath, mocks = {}, globals = {}) {
  const source = fs.readFileSync(path.join(webDir, "src", `${relativePath}.ts`), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  const load = (specifier) => {
    if (specifier === "server-only") return {};
    if (specifier in mocks) return mocks[specifier];
    throw new Error(`읽지 못하는 경로: ${specifier}`);
  };
  new Function("module", "exports", "require", ...Object.keys(globals), js)(mod, mod.exports, load, ...Object.values(globals));
  return mod.exports;
}

const ENDPOINT = "https://fcm.googleapis.com/fcm/send/test";
const KEYS = { p256dh: "B".repeat(87), auth: "a".repeat(22) };
const { parsePushSubscription, isPushEndpoint } = loadModule("lib/push/types");

test("브라우저의 구독 JSON을 표의 세 칸으로 바꾼다", () => {
  assert.deepEqual(parsePushSubscription({ endpoint: ENDPOINT, expirationTime: null, keys: KEYS }), {
    endpoint: ENDPOINT,
    ...KEYS,
  });
});

test("정해진 알림 서버의 https 주소만 기기 주소로 받는다", () => {
  for (const ok of [
    ENDPOINT,
    "https://web.push.apple.com/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
  ]) assert.equal(isPushEndpoint(ok), true, ok);
  for (const bad of [
    "http://fcm.googleapis.com/fcm/send/test",
    "https://fcm.googleapis.com:8443/fcm/send/test",
    "https://fcm.googleapis.com.evil.com/",
    "https://evilfcm.googleapis.com.example/",
    "https://localhost/",
    "https://169.254.169.254/latest/meta-data",
    "",
    null,
    undefined,
    123,
  ]) assert.equal(isPushEndpoint(bad), false, String(bad));
});

test("키가 없거나 길이가 틀리면 받지 않는다", () => {
  for (const body of [
    null,
    "글자",
    {},
    { endpoint: ENDPOINT },
    { endpoint: ENDPOINT, keys: null },
    { endpoint: ENDPOINT, keys: { ...KEYS, p256dh: "짧음" } },
    { endpoint: ENDPOINT, keys: { ...KEYS, auth: "a".repeat(10) } },
  ]) assert.equal(parsePushSubscription(body), null);
});

const VAPID_ENV = { NEXT_PUBLIC_VAPID_PUBLIC_KEY: "p", VAPID_PRIVATE_KEY: "s", VAPID_SUBJECT: "https://example.com" };

async function send(outcome, env = VAPID_ENV, endpoint = ENDPOINT) {
  const names = ["NEXT_PUBLIC_VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"];
  const before = names.map((name) => process.env[name]);
  for (const name of names) {
    if (env[name] === undefined) delete process.env[name];
    else process.env[name] = env[name];
  }
  const calls = [];
  const logs = [];
  const originalError = console.error;
  console.error = (...args) => logs.push(args.join(" "));
  try {
    const { sendPush } = loadModule("lib/push/send", {
      "./types": { isPushEndpoint },
      // 실제 라이브러리에서 보내는 함수만 바꾼다. 이름이 달라지면 여기서 걸린다
      "web-push": {
        ...webPush,
        sendNotification: async (...args) => { calls.push(args); if (outcome instanceof Error) throw outcome; },
      },
    });
    const result = await sendPush({ endpoint, ...KEYS }, { title: "제목", body: "내용", url: "/recipes" });
    return { result, calls, logs };
  } finally {
    console.error = originalError;
    names.forEach((name, i) => { if (before[i] === undefined) delete process.env[name]; else process.env[name] = before[i]; });
  }
}

const httpError = (statusCode) => Object.assign(new Error("거절"), { statusCode });

test("보내기에 성공하면 sent이고, 내용이 그대로 간다", async () => {
  assert.equal(typeof webPush.sendNotification, "function");
  const { result, calls } = await send();
  assert.equal(result, "sent");
  assert.deepEqual(calls[0][0], { endpoint: ENDPOINT, keys: KEYS });
  assert.deepEqual(JSON.parse(calls[0][1]), { title: "제목", body: "내용", url: "/recipes" });
});

test("표에 알림 서버가 아닌 주소가 들어 있으면 보내지 않고 gone이다. 주소는 기록하지 않는다", async () => {
  for (const endpoint of ["https://example.com/hook", "https://localhost/", "http://fcm.googleapis.com/fcm/send/test", ""]) {
    const { result, calls, logs } = await send(undefined, VAPID_ENV, endpoint);
    assert.equal(result, "gone", endpoint);
    assert.equal(calls.length, 0, endpoint);
    assert.equal(logs.length, 1);
    if (endpoint) assert.ok(!logs[0].includes(endpoint));
  }
});

test("기기 주소가 없어졌으면(404, 410) gone이다", async () => {
  assert.equal((await send(httpError(404))).result, "gone");
  assert.equal((await send(httpError(410))).result, "gone");
});

test("HTTP 실패는 failed, 응답 없는 실패는 uncertain이고 기기 주소를 기록하지 않는다", async () => {
  for (const error of [httpError(403), httpError(429), httpError(500), new Error("연결 끊김")]) {
    const { result, logs } = await send(error);
    assert.equal(result, "statusCode" in error ? "failed" : "uncertain");
    assert.ok(!logs.join().includes(ENDPOINT));
  }
});

test("알림 키가 없으면 보내지 않고 failed다", async () => {
  const { result, calls } = await send(undefined, {});
  assert.equal(result, "failed");
  assert.equal(calls.length, 0);
});

// 가짜 DB. admin이 아니면 본인 행만 보이고 지워진다 (RLS 흉내)
function fakeDb(rows, userId) {
  const connect = (isAdmin) => ({
    auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null }, error: null }) },
    from: (table) => {
      // 켜짐은 기기 행으로만 정한다. profiles를 건드리면 여기서 걸린다
      assert.equal(table, "push_subscriptions");
      const filters = [];
      const visible = (row) => (isAdmin || row.user_id === userId) && filters.every((filter) => filter(row));
      let run = async () => ({ data: rows.filter(visible), error: null });
      const query = {
        select: () => query,
        eq: (name, value) => { filters.push((row) => row[name] === value); return query; },
        neq: (name, value) => { filters.push((row) => row[name] !== value); return query; },
        maybeSingle: async () => ({ data: rows.find(visible) ?? null, error: null }),
        delete: () => {
          run = async () => {
            const deleted = rows.filter(visible);
            rows.splice(0, rows.length, ...rows.filter((row) => !visible(row)));
            return { data: deleted, error: null };
          };
          return query;
        },
        upsert: (row, { onConflict }) => {
          run = async () => {
            if (!isAdmin) return { error: { code: "42501" } };
            const old = rows.find((r) => r[onConflict] === row[onConflict]);
            if (old) Object.assign(old, row);
            else rows.push({ ...row });
            return { error: null };
          };
          return query;
        },
        then: (resolve, reject) => run().then(resolve, reject),
      };
      return query;
    },
  });
  return { user: connect(false), admin: connect(true) };
}

async function callApi(file, method, body, { rows, userId, sent = [] }) {
  const db = fakeDb(rows, userId);
  const common = loadModule("app/api/push-subscriptions/common", {
    "@supabase/supabase-js": { isAuthRetryableFetchError: () => false },
    "@/lib/supabase/server": { createClient: async () => db.user },
  });
  const api = loadModule(file, {
    "next/server": { after: (task) => sent.push(task()) },
    "@/lib/push/send": { sendPush: (target, payload) => ({ target, payload }) },
    "@/lib/push/types": loadModule("lib/push/types"),
    "@/lib/supabase/admin": { createAdminClient: () => db.admin },
    "./common": common,
    "../common": common,
  });
  const response = await api[method](new Request("https://app.example", { method, body: JSON.stringify(body) }));
  return { status: response.status, body: await response.json() };
}

const DEVICES = "app/api/push-subscriptions/route";
const CHECK = "app/api/push-subscriptions/check/route";
const SUBSCRIPTION = { endpoint: ENDPOINT, keys: KEYS };

test("알림을 켜면 본인 것으로 저장하고 확인용 알림을 한 통 보낸다", async () => {
  const rows = [];
  const sent = [];
  assert.equal((await callApi(DEVICES, "POST", SUBSCRIPTION, { rows, userId: "A", sent })).status, 200);
  assert.deepEqual(rows, [{ user_id: "A", endpoint: ENDPOINT, ...KEYS }]);
  assert.deepEqual(sent.map(({ payload }) => payload.title), ["소비기한 알림 켜짐"]);
});

test("같은 기기를 다시 저장하면 한 줄로 남고, 마지막에 켠 사람 것이 된다", async () => {
  const rows = [];
  await callApi(DEVICES, "POST", SUBSCRIPTION, { rows, userId: "A" });
  await callApi(DEVICES, "POST", SUBSCRIPTION, { rows, userId: "A" });
  await callApi(DEVICES, "POST", SUBSCRIPTION, { rows, userId: "B" });
  assert.deepEqual(rows.map((row) => row.user_id), ["B"]);
});

test("로그인하지 않으면 401, 양식이 틀리면 400이고 저장하지 않는다", async () => {
  const rows = [];
  assert.equal((await callApi(DEVICES, "POST", SUBSCRIPTION, { rows, userId: null })).status, 401);
  assert.equal((await callApi(DEVICES, "POST", { endpoint: ENDPOINT }, { rows, userId: "A" })).status, 400);
  assert.equal((await callApi(DEVICES, "DELETE", null, { rows, userId: "A" })).status, 400);
  assert.equal((await callApi(CHECK, "POST", {}, { rows, userId: "A" })).status, 400);
  assert.deepEqual(rows, []);
});

test("알림을 끄면 본인 기기만 지운다", async () => {
  const rows = [{ user_id: "A", endpoint: ENDPOINT, ...KEYS }];
  await callApi(DEVICES, "DELETE", { endpoint: ENDPOINT }, { rows, userId: "B" });
  assert.equal(rows.length, 1);
  await callApi(DEVICES, "DELETE", { endpoint: ENDPOINT }, { rows, userId: "A" });
  assert.equal(rows.length, 0);
});

test("모든 기기를 끄면 본인의 기기만 전부 지운다", async () => {
  const other = { user_id: "B", endpoint: `${ENDPOINT}-b`, ...KEYS };
  const rows = [{ user_id: "A", endpoint: ENDPOINT, ...KEYS }, { user_id: "A", endpoint: `${ENDPOINT}-2`, ...KEYS }, other];
  assert.equal((await callApi(DEVICES, "DELETE", { all: true }, { rows, userId: "A" })).status, 200);
  assert.deepEqual(rows, [other]);
});

test("다른 기기가 있는지는 본인 것만 보고 알려 준다", async () => {
  const rows = [{ user_id: "A", endpoint: ENDPOINT, ...KEYS }, { user_id: "B", endpoint: `${ENDPOINT}-b`, ...KEYS }];
  assert.equal((await callApi(CHECK, "POST", { endpoint: ENDPOINT }, { rows, userId: "A" })).body.others, false);
  rows.push({ user_id: "A", endpoint: `${ENDPOINT}-2`, ...KEYS });
  assert.equal((await callApi(CHECK, "POST", { endpoint: ENDPOINT }, { rows, userId: "A" })).body.others, true);
});

test("이 기기가 꺼져 있어도 다른 기기가 있는지 알려 주고, 아무 행도 지우지 않는다", async () => {
  const rows = [{ user_id: "A", endpoint: ENDPOINT, ...KEYS }];
  const off = { ok: true, mine: false, turnedOff: false };
  assert.deepEqual((await callApi(CHECK, "POST", { endpoint: null }, { rows, userId: "A" })).body, { ...off, others: true });
  assert.deepEqual((await callApi(CHECK, "POST", { endpoint: null }, { rows, userId: "B" })).body, { ...off, others: false });
  assert.equal(rows.length, 1);
});

test("같은 기기에서 다른 계정으로 로그인하면 앞사람의 행을 지운다", async () => {
  const other = { user_id: "A", endpoint: `${ENDPOINT}-2`, ...KEYS };
  const rows = [{ user_id: "A", endpoint: ENDPOINT, ...KEYS }, other];
  const mine = await callApi(CHECK, "POST", { endpoint: ENDPOINT }, { rows, userId: "A" });
  assert.deepEqual(mine.body, { ok: true, mine: true, others: true, turnedOff: false });
  assert.equal(rows.length, 2);
  const others = await callApi(CHECK, "POST", { endpoint: ENDPOINT }, { rows, userId: "B" });
  assert.deepEqual(others.body, { ok: true, mine: false, others: false, turnedOff: false });
  // 앞사람의 다른 기기는 그대로 둔다
  assert.deepEqual(rows, [other]);
  // 아무에게도 남아 있지 않으면 다른 기기에서 모두 끈 것이다
  const gone = await callApi(CHECK, "POST", { endpoint: ENDPOINT }, { rows, userId: "A" });
  assert.deepEqual(gone.body, { ok: true, mine: false, others: true, turnedOff: true });
});

// 화면 쪽 알림 코드를 가짜 브라우저에서 돌린다. server에는 이 기기의 행이 누구 것인지 적는다
function openBrowser({ permission = "default", subscribed = false, store = {}, server = {}, storageBlocked = false } = {}) {
  const phone = { permission, subscribed, store, server, asked: 0, offline: false };
  const subscription = {
    endpoint: ENDPOINT,
    toJSON: () => SUBSCRIPTION,
    unsubscribe: async () => { phone.subscribed = false; return true; },
  };
  const registration = {
    pushManager: {
      getSubscription: async () => (phone.subscribed ? subscription : null),
      subscribe: async () => { phone.subscribed = true; return subscription; },
    },
  };
  const notBlocked = () => { if (storageBlocked) throw new Error("저장소 막힘"); };
  const Notification = {
    get permission() { return phone.permission; },
    requestPermission: async () => {
      if (phone.permission === "default") { phone.asked += 1; phone.permission = "granted"; }
      return phone.permission;
    },
  };
  const globals = {
    process: { env: { NEXT_PUBLIC_VAPID_PUBLIC_KEY: "AAAA" } },
    navigator: { locks: createLocks(), serviceWorker: { getRegistration: async () => registration, ready: Promise.resolve(registration) } },
    window: { PushManager: class {}, Notification },
    Notification,
    localStorage: {
      getItem: (key) => { notBlocked(); return store[key] ?? null; },
      setItem: (key, value) => { notBlocked(); store[key] = value; },
      removeItem: (key) => { notBlocked(); delete store[key]; },
    },
    console: { error: () => {} },
    fetch: async (url, { method }) => {
      if (phone.offline) throw new TypeError("연결 안 됨");
      if (url.endsWith("/check")) {
        const mine = server.owner === server.user;
        return Response.json({ ok: true, mine, others: false, turnedOff: !mine && !server.owner });
      }
      server.owner = method === "POST" ? server.user : null;
      return Response.json({ ok: true });
    },
  };
  return { phone, push: loadModule("lib/push/browser", { "@/lib/device": {} }, globals) };
}

test("아직 고르지 않은 기기에는 알림을 켤지 묻고, 켜져 있거나 차단한 기기에는 묻지 않는다", async () => {
  assert.equal(await openBrowser().push.shouldAskPush(), true);
  assert.equal(await openBrowser({ permission: "granted", subscribed: true }).push.shouldAskPush(), false);
  assert.equal(await openBrowser({ permission: "denied" }).push.shouldAskPush(), false);
  assert.equal(await openBrowser({ storageBlocked: true }).push.shouldAskPush(), false);
});

test("로그아웃하면 이 기기의 알림이 꺼지고, 다시 로그인하면 허용 창 없이 켤 수 있다", async () => {
  const { phone, push } = openBrowser({ server: { user: "A" } });
  assert.equal(await push.turnOnPush(), "on");
  assert.equal(phone.asked, 1);

  phone.server.owner = null; // signOut이 서버의 행을 지운다
  await push.cutPushAfterLogout();
  assert.equal(phone.subscribed, false);

  const again = openBrowser(phone);
  await again.push.dropOthersSubscription();
  assert.equal(await again.push.shouldAskPush(), true);
  assert.equal(await again.push.turnOnPush(), "on");
  assert.equal(again.phone.asked, 0);
  assert.equal(await again.push.shouldAskPush(), false);
});

test("로그아웃하지 않고 다른 계정으로 로그인하면 앞사람의 알림을 끄고, 켤지 묻는다", async () => {
  const { phone, push } = openBrowser({ permission: "granted", subscribed: true, server: { owner: "A", user: "B" } });
  // 정리가 끝나기 전에 물어봐도 끝난 뒤의 상태로 답한다
  void push.dropOthersSubscription();
  assert.equal(await push.shouldAskPush(), true);
  assert.equal(phone.subscribed, false);
});

test("다른 기기에서 모든 기기를 껐으면 이 기기도 꺼지고, 켤지 묻지 않는다", async () => {
  const { phone, push } = openBrowser({ permission: "granted", subscribed: true, server: { owner: null, user: "A" } });
  await push.dropOthersSubscription();
  assert.equal(phone.subscribed, false);
  assert.equal(await push.shouldAskPush(), false);
});

test("받지 않기로 했거나 직접 끈 기기에는 다시 묻지 않고, 다시 켜면 그 기록을 지운다", async () => {
  const declined = openBrowser();
  declined.push.rememberDeclined(true);
  assert.equal(await declined.push.shouldAskPush(), false);

  const { phone, push } = openBrowser({ permission: "granted", subscribed: true, server: { owner: "A", user: "A" } });
  assert.equal(await push.turnOffPush(), true);
  assert.equal(phone.subscribed, false);
  assert.equal(await push.shouldAskPush(), false);

  assert.equal(await push.turnOnPush(), "on");
  await push.cutPushAfterLogout();
  assert.equal(await push.shouldAskPush(), true);
});

test("인터넷이 끊겨 끄지 못하면 켜진 채로 남고, 직접 끈 것으로 적지 않는다", async () => {
  const { phone, push } = openBrowser({ permission: "granted", subscribed: true });
  phone.offline = true;
  assert.equal(await push.turnOffPush(), false);
  assert.equal(phone.subscribed, true);
  assert.equal(phone.store.fridgeMatePushDeclined, undefined);
});

test("저장소가 막힌 브라우저에서도 알림을 켜고 끌 수 있다", async () => {
  const { phone, push } = openBrowser({ storageBlocked: true });
  assert.equal(await push.turnOnPush(), "on");
  assert.equal(await push.turnOffPush(), true);
  assert.equal(phone.subscribed, false);
});

// 서비스 워커 파일을 가짜 브라우저에서 돌린다
function loadServiceWorker(windows = []) {
  const handlers = {};
  const shown = [];
  const opened = [];
  const self = {
    location: { origin: "https://app.example" },
    addEventListener: (name, handler) => { handlers[name] = handler; },
    skipWaiting: () => {},
    registration: { showNotification: async (title, options) => { shown.push({ title, ...options }); } },
    clients: {
      matchAll: async ({ includeUncontrolled = false } = {}) =>
        windows.filter((client) => includeUncontrolled || !client.uncontrolled),
      openWindow: async (url) => { opened.push(url); },
    },
  };
  new Function("self", fs.readFileSync(path.join(webDir, "public/sw.js"), "utf8"))(self);
  const fire = async (name, event) => {
    let done;
    handlers[name]({ ...event, waitUntil: (promise) => { done = promise; } });
    await done;
  };
  return { fire, shown, opened };
}

const click = (url) => ({ notification: { close: () => {}, data: { url } } });

test("알림을 받으면 제목과 내용을 띄우고, 누를 주소를 남긴다", async () => {
  const sw = loadServiceWorker();
  await sw.fire("push", { data: { json: () => ({ title: "소비기한 알림", body: "우유 3일 남음", url: "/recipes" }) } });
  assert.equal(sw.shown[0].title, "소비기한 알림");
  assert.equal(sw.shown[0].body, "우유 3일 남음");
  assert.deepEqual(sw.shown[0].data, { url: "/recipes" });
});

test("내용이 없거나 깨져도 알림을 띄운다", async () => {
  const sw = loadServiceWorker();
  await sw.fire("push", { data: null });
  await sw.fire("push", { data: { json: () => { throw new SyntaxError("깨짐"); } } });
  assert.deepEqual(sw.shown.map((n) => n.title), ["소비기한 알림", "소비기한 알림"]);
});

test("알림을 누르면 열려 있는 앱 창을 쓰고, 없으면 새로 연다", async () => {
  const moved = [];
  const client = { focus: async () => client, navigate: async (url) => { moved.push(url); return client; } };
  const withWindow = loadServiceWorker([client]);
  await withWindow.fire("notificationclick", click("/recipes?ingredient=1"));
  assert.deepEqual(moved, ["https://app.example/recipes?ingredient=1"]);
  assert.deepEqual(withWindow.opened, []);

  const closed = loadServiceWorker();
  await closed.fire("notificationclick", click("/recipes"));
  assert.deepEqual(closed.opened, ["https://app.example/recipes"]);
});

test("앱 창이 여러 개여도 맡은 창 하나만 앞으로 가져오고, 움직이지 못하면 새로 연다", async () => {
  const focused = [];
  const stuck = (name, uncontrolled = false) => {
    const client = {
      uncontrolled,
      focus: async () => { focused.push(name); return client; },
      navigate: async () => { throw new TypeError("움직일 수 없는 창"); },
    };
    return client;
  };
  const sw = loadServiceWorker([stuck("맡지 않은 창", true), stuck("마지막에 쓴 창"), stuck("다른 창")]);
  await sw.fire("notificationclick", click("/recipes"));
  assert.deepEqual(focused, ["마지막에 쓴 창"]);
  assert.deepEqual(sw.opened, ["https://app.example/recipes"]);
});

test("우리 앱 밖의 주소나 없는 주소면 첫 화면을 연다", async () => {
  for (const url of ["https://evil.example/", "//evil.example/", undefined]) {
    const sw = loadServiceWorker();
    await sw.fire("notificationclick", click(url));
    assert.deepEqual(sw.opened.map((u) => new URL(u).origin), ["https://app.example"]);
  }
});
