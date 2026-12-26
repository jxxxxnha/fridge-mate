import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";
import { createLocks } from "./fake-locks.mjs";

// 알림 켜기가 끝나지 않을 때 멈추기, 다시 켜기, 늦게 끝난 켜기, 여러 탭 (NOTI-3)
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
 * 가짜 휴대폰 하나와 서버. 구독, 저장소, 잠금은 모든 탭이 같이 쓰고, openTab마다 화면 코드를 따로 읽는다.
 * 기기 주소는 새로 켤 때마다 달라지고, 켜져 있으면 같은 주소를 준다 (실제 브라우저와 같다).
 * - holdNext: 넣은 약속이 끝날 때까지 그 이름의 다음 일 하나가 기다린다. 이름: getRegistration, subscribe, unsubscribe, POST, DELETE, check
 * - status: POST, DELETE, check의 응답. 0이면 연결되지 않는다. 배열이면 차례로 쓰고 마지막 것을 되풀이한다
 * - rows: 서버의 표. 기기 주소 → 사용자. user가 null이면 로그인이 풀린 것이다
 */
function openPhone(t, { permission = "granted", ask, userAgent = ANDROID_CHROME } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const phone = {
    permission, asked: 0, current: null, store: {}, holdNext: {}, status: {}, requests: [],
    rows: new Map(), user: "A", unsubscribeFails: false,
  };
  const hold = async (name) => {
    const wait = phone.holdNext[name];
    delete phone.holdNext[name];
    await wait;
  };
  let made = 0;
  const makeSubscription = (applicationServerKey) => {
    const endpoint = `https://fcm.googleapis.com/fcm/send/${++made}`;
    // 실제 브라우저처럼, 어느 주소에서 부르든 지금 켜져 있는 것을 끈다
    const unsubscribe = async () => {
      await hold("unsubscribe");
      if (phone.unsubscribeFails) throw new Error("해제 실패");
      phone.current = null;
      return true;
    };
    return { endpoint, options: { applicationServerKey: applicationServerKey.buffer }, toJSON: () => ({ endpoint }), unsubscribe };
  };
  const registration = {
    pushManager: {
      getSubscription: async () => phone.current,
      subscribe: async ({ applicationServerKey }) => {
        await hold("subscribe");
        const used = phone.current && new Uint8Array(phone.current.options.applicationServerKey);
        if (used && String(used) !== String(applicationServerKey)) throw new DOMException("다른 키", "InvalidStateError");
        return (phone.current ??= makeSubscription(applicationServerKey));
      },
    },
  };
  const Notification = {
    get permission() { return phone.permission; },
    requestPermission: () => { phone.asked += 1; return ask(phone); },
  };
  const answer = (name, endpoint, all, user) => {
    if (user === null) return Response.json({ ok: false }, { status: 401 });
    if (name === "POST") phone.rows.set(endpoint, user);
    if (name === "DELETE") {
      for (const [key, owner] of phone.rows) if (owner === user && (all || key === endpoint)) phone.rows.delete(key);
    }
    if (name !== "check") return Response.json({ ok: true });
    const mine = phone.rows.get(endpoint) === user;
    const others = [...phone.rows].some(([key, owner]) => owner === user && key !== endpoint);
    if (mine || endpoint === null) return Response.json({ ok: true, mine, others, turnedOff: false });
    return Response.json({ ok: true, mine, others, turnedOff: !phone.rows.delete(endpoint) });
  };
  const fetch = async (url, { method, body }) => {
    const { endpoint, all } = JSON.parse(body);
    const name = url.endsWith("/check") ? "check" : method;
    // 로그인 쿠키는 보내는 순간의 것이 간다
    const { user } = phone;
    phone.requests.push(name);
    await hold(name);
    const planned = phone.status[name];
    const status = (Array.isArray(planned) ? (planned.length > 1 ? planned.shift() : planned[0]) : planned) ?? 200;
    if (status === 0) throw new TypeError("연결 안 됨");
    return status === 200 ? answer(name, endpoint, all, user) : Response.json({ ok: false }, { status });
  };
  const locks = createLocks();
  const tabs = [];

  phone.openTab = () => {
    const window = Object.assign(new EventTarget(), { PushManager: class {}, Notification });
    tabs.push(window);
    // 실제 브라우저처럼, 값이 바뀌면 다른 탭에만 알린다
    const write = (key, value) => {
      if ((phone.store[key] ?? null) === value) return;
      if (value === null) delete phone.store[key];
      else phone.store[key] = value;
      for (const other of tabs) {
        if (other !== window) other.dispatchEvent(Object.assign(new Event("storage"), { key, newValue: value }));
      }
    };
    const globals = {
      process: { env: { NEXT_PUBLIC_VAPID_PUBLIC_KEY: "AAAA" } },
      navigator: {
        userAgent,
        maxTouchPoints: 5,
        locks,
        serviceWorker: {
          getRegistration: async () => { await hold("getRegistration"); return registration; },
          ready: Promise.resolve(registration),
        },
      },
      window,
      Notification,
      localStorage: {
        getItem: (key) => phone.store[key] ?? null,
        setItem: (key, value) => write(key, value),
        removeItem: (key) => write(key, null),
      },
      console: { error: () => {} },
      fetch,
    };
    const push = loadModule("lib/push/browser", globals, { "@/lib/device": loadModule("lib/device", globals) });
    // 화면에 켜졌다고 알린 횟수
    push.shownOn = 0;
    push.onPushTurnedOn?.(() => { push.shownOn += 1; });
    return push;
  };
  return phone;
}

/** 탭이 하나인 휴대폰 */
function openBrowser(t, options) {
  const phone = openPhone(t, options);
  return { phone, push: phone.openTab() };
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
function assertOn(phone, message) {
  assert.ok(phone.current, message);
  assert.deepEqual([...phone.rows], [[phone.current.endpoint, phone.user]], message);
}

function assertOff(phone, message) {
  assert.equal(phone.current, null, message);
  assert.deepEqual([...phone.rows], [], message);
}

/** 로그아웃. 서버가 이 기기의 행을 지우고 쿠키를 지운 뒤 화면이 정리한다 (logout-button.tsx) */
async function logout(phone, push) {
  phone.rows.delete(await push.getPushEndpoint());
  phone.user = null;
  await push.cutPushAfterLogout();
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

test("멈춘 뒤 늦게 허용하면 이어서 켜고 화면에 알린다", async (t) => {
  const answer = later();
  const { phone, push } = openBrowser(t, { permission: "default", ask: () => answer.promise });
  assert.equal(await pressAndWait(t, push), "ask-timeout");
  phone.permission = "granted";
  answer.resolve("granted");
  await settle();
  assertOn(phone);
  assert.equal(push.shownOn, 1);
});

test("멈춘 뒤 받지 않기를 골랐으면 늦게 허용해도 켜지 않는다", async (t) => {
  const answer = later();
  const { phone, push } = openBrowser(t, { permission: "default", ask: () => answer.promise });
  assert.equal(await pressAndWait(t, push), "ask-timeout");
  push.rememberDeclined(true);
  phone.permission = "granted";
  answer.resolve("granted");
  await settle();
  assertOff(phone);
  assert.equal(await push.shouldAskPush(), false);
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
    assert.equal(await push.getPushState(), "off", step);
    assert.equal(await push.turnOnPush(), "on", step);
    assertOn(phone, step);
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

test("다른 계정 정리가 끝나지 않으면 30초 뒤 멈추고, 정리가 끝난 다음에 켠다", async (t) => {
  const { phone, push } = openBrowser(t);
  const check = later();
  phone.holdNext.getRegistration = check.promise;
  void push.dropOthersSubscription();
  assert.equal(await pressAndWait(t, push), "setup-timeout");
  assert.equal(phone.current, null);
  check.resolve();
  await settle();
  assertOn(phone);
});

test("멈춘 뒤 어느 단계가 늦게 끝나도 성공하면 켜 두고 화면에 알린다", async (t) => {
  for (const step of ["getRegistration", "subscribe", "POST"]) {
    const { phone, push } = openBrowser(t);
    push.rememberDeclined(true);
    const slow = later();
    phone.holdNext[step] = slow.promise;
    assert.equal(await pressAndWait(t, push), "setup-timeout", step);
    assert.equal(push.shownOn, 0, step);
    slow.resolve();
    await settle();
    assertOn(phone, step);
    assert.equal(push.shownOn, 1, step);
    assert.equal(await push.getPushState(), "on", step);
    // 켜진 동안에는 묻지 않고, 로그아웃하면 다시 묻는다. 받지 않기로 적어 둔 것이 지워졌다는 뜻이다
    assert.equal(await push.shouldAskPush(), false, step);
    await logout(phone, push);
    assert.equal(await push.shouldAskPush(), true, step);
    t.mock.timers.reset();
  }
});

test("그만 듣겠다고 하면 켜져도 알리지 않는다", async (t) => {
  const { push } = openBrowser(t);
  let heard = 0;
  push.onPushTurnedOn(() => { heard += 1; })();
  assert.equal(await push.turnOnPush(), "on");
  assert.equal(heard, 0);
});

test("멈춘 뒤 늦게 끝난 저장이 실패하면 해제하고, 다음에 다시 묻는다", async (t) => {
  for (const status of [500, 0]) {
    const { phone, push } = openBrowser(t);
    const slow = later();
    phone.holdNext.POST = slow.promise;
    phone.status.POST = status;
    assert.equal(await pressAndWait(t, push), "setup-timeout");
    slow.resolve();
    await settle();
    assertOff(phone);
    assert.equal(push.shownOn, 0);
    assert.equal(await push.shouldAskPush(), true);
    t.mock.timers.reset();
  }
});

test("저장은 됐는데 응답만 받지 못했으면 켜진 것으로 본다", async (t) => {
  const { phone, push } = openBrowser(t);
  const lost = later();
  phone.holdNext.POST = lost.promise;
  phone.status.POST = 0;
  const result = push.turnOnPush();
  await settle();
  phone.rows.set(phone.current.endpoint, "A");
  lost.resolve();
  assert.equal(await result, "on");
  assertOn(phone);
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
    phone.status.POST = status;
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

test("기다리는 사이 이 탭이나 다른 탭에서 껐거나 받지 않기로 했으면, 늦게 끝나도 켜지 않는다", async (t) => {
  const stops = {
    끄기: (push) => push.turnOffPush(),
    "모든 기기 끄기": (push) => push.turnOffPush({ allDevices: true }),
    "받지 않기": (push) => push.rememberDeclined(true),
  };
  for (const [name, stop] of Object.entries(stops)) {
    for (const step of ["getRegistration", "subscribe", "POST"]) {
      for (const where of ["이 탭", "다른 탭"]) {
        const message = `${name}, ${step}, ${where}`;
        const phone = openPhone(t);
        const push = phone.openTab();
        const other = phone.openTab();
        const slow = later();
        phone.holdNext[step] = slow.promise;
        assert.equal(await pressAndWait(t, push), "setup-timeout", message);
        await stop(where === "이 탭" ? push : other);
        slow.resolve();
        await settle();
        assertOff(phone, message);
        assert.equal(push.shownOn + other.shownOn, 0, message);
        assert.equal(await push.shouldAskPush(), false, message);
        t.mock.timers.reset();
      }
    }
  }
});

test("30초가 되기 전에 다른 탭에서 받지 않기로 했으면 실패 문구 없이 멈춘다", async (t) => {
  const phone = openPhone(t);
  const [a, b] = [phone.openTab(), phone.openTab()];
  const slow = later();
  phone.holdNext.subscribe = slow.promise;
  const result = a.turnOnPush();
  await settle();
  b.rememberDeclined(true);
  slow.resolve();
  assert.equal(await result, "stopped");
  assert.equal(a.getTurnOnNotice("stopped"), null);
  assertOff(phone);
});

test("기다리는 사이 로그아웃했으면 켜지 않고, 다른 계정으로 로그인해도 켜지지 않는다", async (t) => {
  for (const step of ["getRegistration", "subscribe", "POST"]) {
    for (const next of [null, "B"]) {
      const message = `${step}, ${next}`;
      const phone = openPhone(t);
      const [a, b] = [phone.openTab(), phone.openTab()];
      const slow = later();
      phone.holdNext[step] = slow.promise;
      assert.equal(await pressAndWait(t, a), "setup-timeout", message);
      await logout(phone, b);
      if (next) b.stopTurningOn();
      phone.user = next;
      slow.resolve();
      await settle();
      assert.equal(phone.current, null, message);
      assert.equal(a.shownOn + b.shownOn, 0, message);
      assert.ok(![...phone.rows.values()].includes("B"), message);
      // 받지 않기로 한 것은 아니다
      assert.equal(await a.shouldAskPush(), true, message);
      t.mock.timers.reset();
    }
  }
});

test("로그아웃하지 않고 다른 계정으로 로그인해도, 앞 계정이 켜던 알림이 새 계정에 켜지지 않는다", async (t) => {
  const { phone, push } = openBrowser(t);
  const slow = later();
  phone.holdNext.subscribe = slow.promise;
  assert.equal(await pressAndWait(t, push), "setup-timeout");
  push.stopTurningOn();
  phone.user = "B";
  slow.resolve();
  await settle();
  assertOff(phone);
});

test("켜 둔 채 같은 계정으로 다시 로그인한 뒤에도, 다른 기기에서 모두 끄면 다시 묻지 않는다", async (t) => {
  const { phone, push } = openBrowser(t);
  assert.equal(await push.turnOnPush(), "on");
  push.stopTurningOn();
  assert.equal(await push.getPushState(), "on");
  phone.rows.clear();
  assert.equal(await push.getPushState(), "off");
  assert.equal(await push.shouldAskPush(), false);
});

test("끈 뒤 다시 누르면 앞의 켜기가 늦게 끝나도 켜진 채로 남는다", async (t) => {
  for (const step of ["getRegistration", "subscribe", "POST"]) {
    const { phone, push } = openBrowser(t);
    const first = later();
    phone.holdNext[step] = first.promise;
    assert.equal(await pressAndWait(t, push), "setup-timeout", step);
    assert.equal(await push.turnOffPush(), true, step);
    assert.equal(await push.turnOnPush(), "on", step);
    first.resolve();
    await settle();
    // 껐을 때 버려진 주소는 서버에도 남지 않는다
    assertOn(phone, step);
    t.mock.timers.reset();
  }
});

test("끄는 일이 끝나기 전에 이 탭이나 다른 탭에서 다시 켜면, 다 끈 뒤에 켜진다", async (t) => {
  for (const step of ["DELETE", "unsubscribe"]) {
    for (const other of [false, true]) {
      const name = `${step}, 다른 탭 ${other}`;
      const { phone, push } = openBrowser(t);
      const again = other ? phone.openTab() : push;
      assert.equal(await push.turnOnPush(), "on", name);
      const slow = later();
      phone.holdNext[step] = slow.promise;
      const turnedOff = push.turnOffPush();
      await settle();
      const turnedOn = again.turnOnPush();
      await settle();
      slow.resolve();
      assert.equal(await turnedOff, true, name);
      assert.equal(await turnedOn, "on", name);
      assertOn(phone, name);
      assert.equal(await push.getPushState(), "on", name);
      t.mock.timers.reset();
    }
  }
});

test("켜는 사이 껐는데 해제하지 못해도 서버에서는 지워서 알림이 오지 않는다", async (t) => {
  const { phone, push } = openBrowser(t);
  const slow = later();
  phone.holdNext.POST = slow.promise;
  assert.equal(await pressAndWait(t, push), "setup-timeout");
  phone.unsubscribeFails = true;
  push.rememberDeclined(true);
  slow.resolve();
  await settle();
  assert.deepEqual([...phone.rows], []);
  assert.equal(await push.getPushState(), "off");
  // 다음에 확인할 때 브라우저 쪽도 해제한다
  phone.unsubscribeFails = false;
  await push.dropOthersSubscription();
  assertOff(phone);
});

test("[리뷰 1] 다른 탭에서 켠 뒤에 앞 탭의 구독이 늦게 끝나도 켜진 채로 남는다", async (t) => {
  const phone = openPhone(t);
  const [a, b] = [phone.openTab(), phone.openTab()];
  const slow = later();
  phone.holdNext.subscribe = slow.promise;
  assert.equal(await pressAndWait(t, a), "setup-timeout");
  assert.equal(await b.turnOnPush(), "on");
  slow.resolve();
  await settle();
  assertOn(phone);
  // 실패로 알린 앞 탭의 화면도 켜짐으로 바뀐다
  assert.equal(a.shownOn, 1);
});

test("[리뷰 2] 저장을 기다리는 사이 다른 탭이 켰으면, 시간이 지나도 켜진 채로 남고 켜짐으로 답한다", async (t) => {
  const phone = openPhone(t);
  const [a, b] = [phone.openTab(), phone.openTab()];
  phone.holdNext.POST = never();
  const waiting = pressAndWait(t, a);
  await settle();
  assert.equal(await b.turnOnPush(), "on");
  const result = await waiting;
  assertOn(phone);
  assert.equal(result, "on");
});

test("[리뷰 3] 다른 탭에서 켜 둔 상태에서 저장만 실패하면 해제하지 않고 켜짐으로 답한다", async (t) => {
  const phone = openPhone(t);
  const [a, b] = [phone.openTab(), phone.openTab()];
  assert.equal(await b.turnOnPush(), "on");
  phone.status.POST = 500;
  const result = await a.turnOnPush();
  assertOn(phone);
  assert.equal(result, "on");
});

test("[리뷰 4] 해제가 안 되는 브라우저에서 늦게 저장되면, 켜진 것과 화면이 맞는다", async (t) => {
  const { phone, push } = openBrowser(t);
  phone.unsubscribeFails = true;
  const slow = later();
  phone.holdNext.POST = slow.promise;
  assert.equal(await pressAndWait(t, push), "setup-timeout");
  slow.resolve();
  await settle();
  assertOn(phone);
  assert.equal(push.shownOn, 1);
});

test("[리뷰 5] 늦게 저장된 것을 서버에서 지우다 500이면 다시 시도하고, 세 번까지만 한다", async (t) => {
  for (const [statuses, tries, left] of [[[500, 500, 200], 3, 0], [[500], 3, 1], [[0, 200], 2, 0], [[401], 1, 1]]) {
    const { phone, push } = openBrowser(t);
    const slow = later();
    phone.holdNext.POST = slow.promise;
    assert.equal(await pressAndWait(t, push), "setup-timeout");
    push.rememberDeclined?.(true);
    phone.status.DELETE = statuses;
    slow.resolve();
    for (let i = 0; i < 10; i++) {
      await settle();
      t.mock.timers.tick(10_000);
    }
    assert.equal(phone.requests.filter((name) => name === "DELETE").length, tries);
    assert.equal(phone.rows.size, left);
    assert.equal(phone.current, null);
    t.mock.timers.reset();
  }
});

test("서버에서 지우기를 다시 시도하는 사이 다시 켰으면, 켠 것은 지우지 않는다", async (t) => {
  const { phone, push } = openBrowser(t);
  const slow = later();
  phone.holdNext.POST = slow.promise;
  assert.equal(await pressAndWait(t, push), "setup-timeout");
  // 해제가 안 돼서 다시 켤 때 같은 주소를 쓴다
  phone.unsubscribeFails = true;
  phone.status.DELETE = [500, 200];
  push.rememberDeclined(true);
  slow.resolve();
  await settle();
  assert.equal(await push.turnOnPush(), "on");
  t.mock.timers.tick(10_000);
  await settle();
  assertOn(phone);
});

test("다른 탭이 저장하는 중이면, 앱을 새로 연 탭이 그 구독을 해제하지 않는다", async (t) => {
  const phone = openPhone(t);
  const [a, b] = [phone.openTab(), phone.openTab()];
  const slow = later();
  phone.holdNext.POST = slow.promise;
  const result = a.turnOnPush();
  await settle();
  assert.equal(await b.getPushState(), "off");
  slow.resolve();
  assert.equal(await result, "on");
  assertOn(phone);
  assert.equal(await b.shouldAskPush(), false);
});

test("두 탭이 같이 켜다가 한쪽 저장만 실패해도 켜진다", async (t) => {
  const phone = openPhone(t);
  const [a, b] = [phone.openTab(), phone.openTab()];
  const slow = later();
  phone.holdNext.POST = slow.promise;
  phone.status.POST = [500, 200];
  const first = a.turnOnPush();
  await settle();
  // 먼저 답을 받는 b가 실패하고, a가 뒤에 성공한다
  const second = await b.turnOnPush();
  slow.resolve();
  assert.equal(second, "failed");
  assert.equal(await first, "on");
  assertOn(phone);
  assert.equal(b.shownOn, 1);
});

test("저장에 실패하고 확인도 못 하면 해제하지 않되 꺼짐으로 보이고, 다음에 열 때 정리하고 다시 묻는다", async (t) => {
  for (const status of [500, 0]) {
    const phone = openPhone(t);
    phone.status = { POST: status, check: status };
    const push = phone.openTab();
    assert.equal(await push.turnOnPush(), "failed");
    assert.ok(phone.current);
    assert.equal(await push.getPushState(), "off");

    phone.status = {};
    const again = phone.openTab();
    await again.dropOthersSubscription();
    assertOff(phone);
    assert.equal(await again.shouldAskPush(), true);
    t.mock.timers.reset();
  }
});

test("켜져 있는데 확인만 못 하면 켜진 채로 둔다", async (t) => {
  const { phone, push } = openBrowser(t);
  assert.equal(await push.turnOnPush(), "on");
  phone.status.check = 500;
  assert.equal(await push.getPushState(), "on");
  assertOn(phone);
});

test("끄지 못하면 켜진 채로 남고, 다시 끌 수 있다", async (t) => {
  const { phone, push } = openBrowser(t);
  assert.equal(await push.turnOnPush(), "on");
  phone.status.DELETE = [500, 200];
  assert.equal(await push.turnOffPush(), false);
  assertOn(phone);
  assert.equal(await push.getPushState(), "on");
  assert.equal(await push.turnOffPush(), true);
  assertOff(phone);
});

test("예전 공개 키로 켠 주소는 새 키로 바꾸고, 지금 키로 켠 주소는 해제하지 않는다", async (t) => {
  const old = openBrowser(t);
  assert.equal(await old.push.turnOnPush(), "on");
  const before = old.phone.current.endpoint;
  old.phone.current.options.applicationServerKey = new Uint8Array([9]).buffer;
  assert.equal(await old.push.turnOnPush(), "on");
  assert.notEqual(old.phone.current.endpoint, before);
  t.mock.timers.reset();

  const same = openBrowser(t);
  assert.equal(await same.push.turnOnPush(), "on");
  same.phone.holdNext.subscribe = Promise.reject(new Error("거절"));
  assert.equal(await same.push.turnOnPush(), "on");
  assertOn(same.phone);
});

test("두 화면에서 같이 켜도 하나로 켜지고 둘 다 켜짐을 받는다", async (t) => {
  const { phone, push } = openBrowser(t);
  assert.deepEqual(await Promise.all([push.turnOnPush(), push.turnOnPush()]), ["on", "on"]);
  assertOn(phone);
});

test("서버가 저장을 거절하면 failed이고 브라우저 쪽도 꺼진다", async (t) => {
  const { phone, push } = openBrowser(t);
  phone.status.POST = 500;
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
