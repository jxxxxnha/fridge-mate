import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

// 알림 켜기가 끝나지 않을 때 멈추기, 다시 켜기, 늦게 끝난 일 되돌리기 (NOTI-3)
const webDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadModule(relativePath, globals, mocks = {}) {
  const source = fs.readFileSync(path.join(webDir, "src", `${relativePath}.ts`), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  new Function("module", "exports", "require", ...Object.keys(globals), js)(
    mod,
    mod.exports,
    (specifier) => {
      if (specifier in mocks) return mocks[specifier];
      throw new Error(`읽지 못하는 경로: ${specifier}`);
    },
    ...Object.values(globals),
  );
  return mod.exports;
}

const ANDROID = "Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 (KHTML, like Gecko)";
const SAMSUNG = `${ANDROID} SamsungBrowser/31.0 Chrome/138.0.0.0 Mobile Safari/537.36`;
const ANDROID_CHROME = `${ANDROID} Chrome/143.0.0.0 Mobile Safari/537.36`;
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)";

const USE_CHROME = "삼성 인터넷에서 켜기 실패 · Chrome으로 열어 설치한 뒤 켜기";
const PRESS_ALLOW = "허용 안 됨 · 허용 창에서 '허용'을 누르고 다시 켜기";
const FAILED = "알림 켜기 실패";

const LIMIT_MS = 30_000;
const never = () => new Promise(() => {});
/** 밖에서 끝내는 약속 */
function later() {
  const handle = {};
  handle.promise = new Promise((resolve, reject) => Object.assign(handle, { resolve, reject }));
  return handle;
}
/** 이미 끝난 일들의 뒷일이 모두 돌 때까지 기다린다. 가짜 시계는 움직이지 않는다 */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/**
 * 가짜 브라우저와 서버. 기기 주소는 새로 켤 때마다 달라지고, 켜져 있으면 같은 주소를 준다 (실제 브라우저와 같다).
 * holdNext에 넣은 약속이 끝날 때까지 그 이름의 다음 일 하나가 기다린다. 이름: getRegistration, subscribe, POST, unsubscribe
 */
function openBrowser(t, { permission = "granted", ask, userAgent = ANDROID_CHROME } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const phone = { permission, asked: 0, current: null, rows: new Set(), store: {}, holdNext: {}, status: 200 };
  const hold = async (name) => {
    const wait = phone.holdNext[name];
    delete phone.holdNext[name];
    await wait;
  };
  let made = 0;
  const makeSubscription = () => {
    const endpoint = `https://fcm.googleapis.com/fcm/send/${++made}`;
    // 실제 브라우저처럼, 어느 주소에서 부르든 지금 켜져 있는 것을 끈다
    const unsubscribe = async () => { await hold("unsubscribe"); phone.current = null; return true; };
    return { endpoint, toJSON: () => ({ endpoint }), unsubscribe };
  };
  const registration = {
    pushManager: {
      getSubscription: async () => phone.current,
      subscribe: async () => { await hold("subscribe"); return (phone.current ??= makeSubscription()); },
    },
  };
  const Notification = {
    get permission() { return phone.permission; },
    requestPermission: () => { phone.asked += 1; return ask(phone); },
  };
  const globals = {
    process: { env: { NEXT_PUBLIC_VAPID_PUBLIC_KEY: "AAAA" } },
    navigator: {
      userAgent,
      maxTouchPoints: 5,
      serviceWorker: {
        getRegistration: async () => { await hold("getRegistration"); return registration; },
        ready: Promise.resolve(registration),
      },
    },
    window: { PushManager: class {}, Notification },
    Notification,
    localStorage: {
      getItem: (key) => phone.store[key] ?? null,
      setItem: (key, value) => { phone.store[key] = value; },
      removeItem: (key) => { delete phone.store[key]; },
    },
    console: { error: () => {} },
    fetch: async (url, { method, body }) => {
      const { endpoint } = JSON.parse(body);
      await hold(method);
      if (phone.status !== 200) return Response.json({ ok: false }, { status: phone.status });
      if (method === "POST") phone.rows.add(endpoint);
      else phone.rows.delete(endpoint);
      return Response.json({ ok: true });
    },
  };
  return { phone, push: loadModule("lib/push/browser", globals, { "@/lib/device": loadModule("lib/device", globals) }) };
}

/** 켜기를 누르고 30초가 지날 때까지 기다린 결과. 29.9초까지는 끝나지 않아야 한다 */
async function pressAndWait(t, push) {
  let result = null;
  void push.turnOnPush().then((value) => { result = value; });
  await settle();
  t.mock.timers.tick(LIMIT_MS - 100);
  await settle();
  assert.equal(result, null, "30초가 되기 전에 멈춤");
  t.mock.timers.tick(100);
  await settle();
  return result;
}

/** 브라우저와 서버가 같은 기기 주소 하나로 켜져 있는지 */
function assertOn(phone) {
  assert.ok(phone.current);
  assert.deepEqual([...phone.rows], [phone.current.endpoint]);
}

function assertOff(phone) {
  assert.equal(phone.current, null);
  assert.deepEqual([...phone.rows], []);
}

test("허용하면 켜지고, 이미 허용한 기기에는 다시 묻지 않는다", async (t) => {
  const { phone, push } = openBrowser(t, { permission: "default", ask: async (p) => (p.permission = "granted") });
  assert.equal(await push.turnOnPush(), "on");
  assertOn(phone);
  assert.equal(await push.turnOffPush(), true);
  assertOff(phone);
  assert.equal(await push.turnOnPush(), "on");
  assertOn(phone);
  assert.equal(phone.asked, 1);
});

test("허용 창은 누름 처리 안에서 바로 부른다", (t) => {
  const { phone, push } = openBrowser(t, { permission: "default", ask: never });
  void push.turnOnPush();
  assert.equal(phone.asked, 1);
});

test("거절하면 denied이고, 이미 거절한 기기에는 묻지 않는다", async (t) => {
  const { phone, push } = openBrowser(t, { permission: "default", ask: async (p) => (p.permission = "denied") });
  assert.equal(await push.turnOnPush(), "denied");
  assert.equal(await push.turnOnPush(), "denied");
  assert.equal(phone.asked, 1);
  assertOff(phone);
});

test("허용 창이 고르지 않고 닫히면 바로 dismissed다", async (t) => {
  const { phone, push } = openBrowser(t, { permission: "default", ask: async () => "default" });
  assert.equal(await push.turnOnPush(), "dismissed");
  assertOff(phone);
});

test("허용의 답이 오지 않으면 30초 뒤 멈추고, 다시 눌러 켤 수 있다", async (t) => {
  let ask = never;
  const { phone, push } = openBrowser(t, { permission: "default", ask: (p) => ask(p) });
  assert.equal(await pressAndWait(t, push), "ask-timeout");
  assertOff(phone);

  ask = async (p) => (p.permission = "granted");
  assert.equal(await push.turnOnPush(), "on");
  assertOn(phone);
});

test("멈춘 뒤 늦게 허용해도 저절로 켜지지 않고, 다시 누르면 묻지 않고 켜진다", async (t) => {
  const answer = later();
  const { phone, push } = openBrowser(t, { permission: "default", ask: () => answer.promise });
  assert.equal(await pressAndWait(t, push), "ask-timeout");
  phone.permission = "granted";
  answer.resolve("granted");
  await settle();
  assertOff(phone);

  assert.equal(await push.turnOnPush(), "on");
  assert.equal(phone.asked, 1);
});

test("답은 오지 않았어도 30초 안에 골랐으면 고른 대로 한다", async (t) => {
  const pick = (permission) => (p) => { p.permission = permission; return never(); };
  const allowed = openBrowser(t, { permission: "default", ask: pick("granted") });
  assert.equal(await pressAndWait(t, allowed.push), "on");
  assertOn(allowed.phone);
  t.mock.timers.reset();
  const refused = openBrowser(t, { permission: "default", ask: pick("denied") });
  assert.equal(await pressAndWait(t, refused.push), "denied");
});

test("허용한 뒤의 어느 단계가 끝나지 않아도 30초 뒤 멈추고, 다시 눌러 켤 수 있다", async (t) => {
  for (const step of ["getRegistration", "subscribe", "POST"]) {
    const { phone, push } = openBrowser(t);
    phone.holdNext[step] = never();
    assert.equal(await pressAndWait(t, push), "setup-timeout", step);
    assertOff(phone);
    assert.equal(await push.turnOnPush(), "on", step);
    assertOn(phone);
    t.mock.timers.reset();
  }
});

test("허용 뒤의 단계들은 합쳐서 30초다", async (t) => {
  const { phone, push } = openBrowser(t);
  const registration = later();
  phone.holdNext = { getRegistration: registration.promise, subscribe: never() };
  let result = null;
  void push.turnOnPush().then((value) => { result = value; });
  await settle();
  t.mock.timers.tick(20_000);
  registration.resolve();
  await settle();
  t.mock.timers.tick(10_000);
  await settle();
  assert.equal(result, "setup-timeout");
});

test("다른 계정 정리가 끝나지 않아도 30초 뒤 멈추고, 그동안 새로 켜지 않는다", async (t) => {
  const { phone, push } = openBrowser(t);
  const check = later();
  phone.holdNext.getRegistration = check.promise;
  void push.dropOthersSubscription();
  assert.equal(await pressAndWait(t, push), "setup-timeout");
  check.resolve();
  await settle();
  assertOff(phone);
});

test("멈춘 뒤 늦게 만들어진 주소는 지운다", async (t) => {
  const { phone, push } = openBrowser(t);
  const subscribed = later();
  phone.holdNext.subscribe = subscribed.promise;
  assert.equal(await pressAndWait(t, push), "setup-timeout");
  subscribed.resolve();
  await settle();
  assertOff(phone);
  assert.equal(await push.shouldAskPush(), true);
});

test("멈춘 뒤 늦게 서버에 저장되면 서버에서도 지운다", async (t) => {
  const { phone, push } = openBrowser(t);
  const saved = later();
  phone.holdNext.POST = saved.promise;
  assert.equal(await pressAndWait(t, push), "setup-timeout");
  assert.equal(phone.current, null);
  saved.resolve();
  await settle();
  assertOff(phone);
});

test("다시 눌러 켠 뒤에 앞의 켜기가 늦게 끝나도 켜진 채로 남는다", async (t) => {
  for (const step of ["getRegistration", "subscribe", "POST"]) {
    const { phone, push } = openBrowser(t);
    const first = later();
    phone.holdNext[step] = first.promise;
    assert.equal(await pressAndWait(t, push), "setup-timeout", step);
    assert.equal(await push.turnOnPush(), "on", step);
    first.resolve();
    await settle();
    assertOn(phone);
    t.mock.timers.reset();
  }
});

test("앞의 구독이 늦게 거절돼도 다시 눌러 켠 주소를 지우지 않는다", async (t) => {
  const { phone, push } = openBrowser(t);
  const first = later();
  phone.holdNext.subscribe = first.promise;
  assert.equal(await pressAndWait(t, push), "setup-timeout");
  assert.equal(await push.turnOnPush(), "on");
  first.reject(new Error("거절"));
  await settle();
  assertOn(phone);
});

test("다시 켜는 중에 앞의 주소가 늦게 만들어지면 이어서 쓰고, 다시 켜기도 실패하면 지운다", async (t) => {
  for (const status of [200, 500]) {
    const { phone, push } = openBrowser(t);
    const first = later();
    phone.holdNext.subscribe = first.promise;
    assert.equal(await pressAndWait(t, push), "setup-timeout");

    const second = later();
    phone.holdNext.getRegistration = second.promise;
    phone.status = status;
    const again = push.turnOnPush();
    await settle();
    first.resolve();
    await settle();
    second.resolve();
    assert.equal(await again, status === 200 ? "on" : "failed");
    (status === 200 ? assertOn : assertOff)(phone);
    t.mock.timers.reset();
  }
});

test("앞의 주소를 지우는 중에 다시 누르면 다 지운 뒤에 켠다", async (t) => {
  const { phone, push } = openBrowser(t);
  const removed = later();
  phone.holdNext = { POST: never(), unsubscribe: removed.promise };
  assert.equal(await pressAndWait(t, push), "setup-timeout");
  const again = push.turnOnPush();
  await settle();
  removed.resolve();
  assert.equal(await again, "on");
  assertOn(phone);
});

test("직접 끈 뒤에 앞의 켜기가 늦게 끝나도 꺼진 채로 남는다", async (t) => {
  const { phone, push } = openBrowser(t);
  const first = later();
  phone.holdNext.subscribe = first.promise;
  assert.equal(await pressAndWait(t, push), "setup-timeout");
  assert.equal(await push.turnOnPush(), "on");
  assert.equal(await push.turnOffPush(), true);
  first.resolve();
  await settle();
  assertOff(phone);
  assert.equal(await push.shouldAskPush(), false);
});

test("두 화면에서 같이 켜면 한 번만 켜고 결과를 같이 받는다", async (t) => {
  const { phone, push } = openBrowser(t);
  assert.deepEqual(await Promise.all([push.turnOnPush(), push.turnOnPush()]), ["on", "on"]);
  assertOn(phone);
});

test("서버가 저장을 거절하면 failed이고 브라우저 쪽도 꺼진다", async (t) => {
  const { phone, push } = openBrowser(t);
  phone.status = 500;
  assert.equal(await push.turnOnPush(), "failed");
  assertOff(phone);
});

test("켜지 못한 까닭은 브라우저에 맞춰 보여 주고, Chrome 안내는 안드로이드 삼성 인터넷에만 나온다", (t) => {
  const cases = [
    ["안드로이드 삼성 인터넷", SAMSUNG, USE_CHROME, USE_CHROME],
    ["안드로이드 Chrome", ANDROID_CHROME, PRESS_ALLOW, FAILED],
    ["아이폰", IPHONE, PRESS_ALLOW, FAILED],
    ["PC Chrome", `${WINDOWS} Chrome/143.0.0.0 Safari/537.36`, PRESS_ALLOW, FAILED],
    ["PC 삼성 인터넷", `${WINDOWS} SamsungBrowser/31.0 Chrome/138.0.0.0 Safari/537.36`, PRESS_ALLOW, FAILED],
  ];
  for (const [name, userAgent, askTimeout, setupTimeout] of cases) {
    const { push } = openBrowser(t, { userAgent });
    t.mock.timers.reset();
    assert.equal(push.getTurnOnNotice("ask-timeout"), askTimeout, name);
    assert.equal(push.getTurnOnNotice("setup-timeout"), setupTimeout, name);
    assert.equal(push.getTurnOnNotice("dismissed"), PRESS_ALLOW, name);
    assert.equal(push.getTurnOnNotice("failed"), FAILED, name);
    assert.equal(push.getTurnOnNotice("on"), null, name);
    assert.equal(push.getTurnOnNotice("denied"), null, name);
  }
});
