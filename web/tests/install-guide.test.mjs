import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

// 기기에 맞는 홈 화면 추가 방법과 안드로이드 설치 창 (NOTI-6)
const webDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

/** globals는 브라우저에만 있는 것(navigator, window 등)의 가짜 값 */
function loadModule(relativePath, globals = {}, mocks = {}) {
  const source = fs.readFileSync(path.join(webDir, "src", `${relativePath}.ts`), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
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

function loadGuide(userAgent, { maxTouchPoints = 5, href = "https://example.com/login", localStorage } = {}) {
  const url = new URL(href);
  const globals = {
    navigator: { userAgent, maxTouchPoints },
    window: { location: { origin: url.origin, pathname: url.pathname, search: url.search } },
    localStorage,
  };
  return loadModule("lib/install-guide", globals, { "@/lib/device": loadModule("lib/device", globals) });
}

const IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const IPAD = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const ANDROID = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko)";
const SAMSUNG = `${ANDROID} SamsungBrowser/31.0 Chrome/138.0.0.0 Mobile Safari/537.36`;
const WEBVIEW = "Mozilla/5.0 (Linux; Android 16; SM-S938N Build/BP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko)";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)";
const KAKAO_IOS = `${IOS} Mobile/15E148 KAKAOTALK/25.9.1 (INAPP)`;
const KAKAO_ANDROID = `${WEBVIEW} Version/4.0 Chrome/143.0.7499.52 Mobile Safari/537.36;KAKAOTALK 2510610`;

test("브라우저마다 누를 버튼과 그 위치를 순서대로 알려 준다", () => {
  const ADD = ["list-last 홈 화면에 추가", "confirm-top 추가"];
  const cases = [
    ["아이폰 Safari 28", `${IOS} Version/28.0 Mobile/15E148 Safari/604.1`, ["safari-menu 페이지 메뉴", "list-first 공유", ...ADD]],
    ["아이폰 Safari 27", `${IOS} Version/27.1 Mobile/15E148 Safari/604.1`, ["safari-menu 페이지 메뉴", "list-first 공유", ...ADD]],
    ["아이폰 Safari 26", `${IOS} Version/26.0 Mobile/15E148 Safari/604.1`, ["safari-more 더 보기", "list-first 공유", ...ADD]],
    ["아이폰 Safari 18", `${IOS} Version/18.5 Mobile/15E148 Safari/604.1`, ["bottom-center 공유", ...ADD]],
    ["아이폰 Chrome", `${IOS} CriOS/143.0.7499.92 Mobile/15E148 Safari/604.1`, ["top-inside 공유", ...ADD]],
    // Edge는 Safari의 버전도 같이 알려서, Safari로 잘못 보면 없는 버튼을 찾게 된다
    ["아이폰 Edge", `${IOS} Version/27.0 EdgiOS/143.0.0.0 Mobile/15E148 Safari/605.1.15`, ["list-first 공유", ...ADD]],
    ["아이패드 Safari 27", `${IPAD} Version/27.1 Safari/605.1.15`, ["top-outside 공유", "list-last 더 보기", ...ADD]],
    ["아이패드 Safari 18", `${IPAD} Version/18.5 Safari/605.1.15`, ["top-outside 공유", ...ADD]],
    ["안드로이드 Chrome", `${ANDROID} Chrome/143.0.0.0 Mobile Safari/537.36`, ["top-outside 더보기", "list-last 설치 및 바로가기 만들기", "list-first 설치"]],
    ["안드로이드 Edge", `${ANDROID} Chrome/143.0.0.0 Mobile Safari/537.36 EdgA/143.0.0.0`, ["button 브라우저 메뉴", "list-last 홈 화면에 추가"]],
    ["안드로이드 Firefox", "Mozilla/5.0 (Android 16; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0", ["button 브라우저 메뉴", "list-last 홈 화면에 추가"]],
  ];
  for (const [name, userAgent, expected] of cases) {
    const guide = loadGuide(userAgent).getInstallGuide();
    assert.equal(guide?.kind, "steps", name);
    assert.deepEqual(guide.steps.map((step) => `${step.picture} ${step.name}`), expected, name);
    // 글자 없는 버튼은 아이콘과 위치가 있어야 찾을 수 있다
    for (const step of guide.steps) assert.ok(!step.iconOnly || (step.icon && step.where), `${name}: ${step.name}`);
  }
});

test("안드로이드 삼성 인터넷에서는 추가하는 순서 대신 Chrome으로 옮기라고 안내한다", () => {
  const guide = loadGuide(SAMSUNG);
  assert.deepEqual(guide.getInstallGuide(), { kind: "use-chrome" });
  assert.match(guide.USE_CHROME.how, /Chrome/);
  // 늘 안 된다고 단정하지 않는다
  assert.match(guide.USE_CHROME.why, /않을 수 있음$/);
  // 카카오톡 안에서 열면 갤럭시에서도 카카오톡 안내가 나온다
  assert.equal(loadGuide(KAKAO_ANDROID).getInstallGuide().kind, "in-app");
});

test("추가해야 하는 이유에 기기 이름이 맞게 나온다", () => {
  assert.match(loadGuide(`${IOS} Version/27.1 Mobile/15E148 Safari/604.1`).getIosReason(), /^아이폰은 /);
  assert.match(loadGuide(`${IPAD} Version/27.1 Safari/605.1.15`).getIosReason(), /^아이패드는 /);
});

test("다른 앱 안에서 열었으면 그 앱의 이름을 알려 준다", () => {
  const cases = [
    [KAKAO_IOS, "카카오톡"],
    [KAKAO_ANDROID, "카카오톡"],
    [`${IOS} Mobile/15E148 Instagram 408.0.0.0 (iPhone17,1; iOS 27_1; ko_KR)`, "인스타그램"],
    [`${IOS} Mobile/15E148 [FBAN/FBIOS;FBAV/540.0.0.0]`, "페이스북"],
    // 네이버와 라인은 Safari라고도 알린다
    [`${IOS} Version/27.0 Mobile/15E148 Safari/605.1 NAVER(inapp; search; 2000; 12.15.1; 17PRO)`, "네이버 앱"],
    [`${IOS} Mobile/15E148 Safari Line/15.19.0`, "라인"],
    [`${IOS} Mobile/15E148 SomeApp/1.0`, null],
    [`${WEBVIEW} Version/4.0 Chrome/143.0.7499.52 Mobile Safari/537.36 SomeApp/1.0`, null],
  ];
  for (const [userAgent, appName] of cases) {
    assert.deepEqual(loadGuide(userAgent).getInstallGuide(), { kind: "in-app", appName }, userAgent);
  }
});

test("PC에는 보여 줄 방법이 없다", () => {
  assert.equal(loadGuide(`${WINDOWS} Chrome/143.0.0.0 Safari/537.36`, { maxTouchPoints: 10 }).getInstallGuide(), null);
  assert.equal(loadGuide(`${IPAD} Version/27.1 Safari/605.1.15`, { maxTouchPoints: 0 }).getInstallGuide(), null);
});

test("앱 안에서 브라우저로 여는 주소는 기기와 앱마다 다르다", () => {
  const href = "https://example.com/login?next=%2Frecipes%3Fids%3D1%262";
  const kakao = `kakaotalk://web/openExternal?url=${encodeURIComponent(href)}`;
  assert.equal(loadGuide(KAKAO_IOS).getExternalBrowserUrl(href), kakao);
  assert.equal(loadGuide(KAKAO_ANDROID).getExternalBrowserUrl(href), kakao);
  assert.equal(loadGuide(`${IOS} Mobile/15E148 Instagram 408.0`).getExternalBrowserUrl(href), `x-safari-${href}`);
  assert.equal(
    loadGuide(`${WEBVIEW} Chrome/143.0 Instagram 408.0 Android`).getExternalBrowserUrl(href),
    "intent://example.com/login?next=%2Frecipes%3Fids%3D1%262#Intent;scheme=https;end",
  );
});

test("옮겨 갈 주소에는 로그인 뒤 돌아갈 곳만 남긴다", () => {
  const share = (href) => loadGuide(KAKAO_IOS, { href }).getShareableUrl();
  assert.equal(share("https://example.com/login?error=failed&next=%2Ffridge%3Ftab%3Dfridge&code=abc"), "https://example.com/login?next=%2Ffridge%3Ftab%3Dfridge");
  assert.equal(share("https://example.com/login?error=failed"), "https://example.com/login");
  assert.equal(share("https://example.com/my/install"), "https://example.com/my/install");
});

test("닫은 것을 기억하고, 저장소가 막혀 있으면 닫은 것으로 친다", () => {
  const saved = new Map();
  const localStorage = { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  const guide = loadGuide(KAKAO_IOS, { localStorage });
  assert.equal(guide.isInstallGuideClosed(), false);
  guide.closeInstallGuide();
  assert.equal(guide.isInstallGuideClosed(), true);

  const block = () => { throw new Error("막힘"); };
  const blocked = loadGuide(KAKAO_IOS, { localStorage: { getItem: block, setItem: block } });
  const originalError = console.error;
  console.error = () => {};
  try {
    assert.equal(blocked.isInstallGuideClosed(), true);
    assert.doesNotThrow(() => blocked.closeInstallGuide());
  } finally {
    console.error = originalError;
  }
});

test("설치 창에서 처음 취소하면 한 번 더 묻고, 두 번째 취소부터는 닫은 것으로 친다", () => {
  const saved = new Map();
  const localStorage = { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  const guide = loadGuide(`${ANDROID} Chrome/143.0.0.0 Mobile Safari/537.36`, { localStorage });
  guide.cancelInstallDialog();
  assert.equal(guide.isInstallGuideClosed(), false);
  guide.cancelInstallDialog();
  assert.equal(guide.isInstallGuideClosed(), true);

  const block = () => { throw new Error("막힘"); };
  const blocked = loadGuide(`${ANDROID} Chrome/143.0.0.0 Mobile Safari/537.36`, { localStorage: { getItem: block, setItem: block } });
  const originalError = console.error;
  console.error = () => {};
  try {
    assert.doesNotThrow(() => blocked.cancelInstallDialog());
  } finally {
    console.error = originalError;
  }
});

test("홈 화면 앱은 둘 중 하나만 알려 줘도 알아본다", () => {
  const isInstalled = (matches, standalone) =>
    loadModule("lib/device", { navigator: { standalone }, window: { matchMedia: () => ({ matches }) } }).isInstalledApp();
  assert.equal(isInstalled(true, undefined), true);
  assert.equal(isInstalled(false, true), true);
  assert.equal(isInstalled(false, false), false);
  assert.equal(isInstalled(false, undefined), false);
});

// 안드로이드 설치 창. 브라우저가 보내는 신호를 흉내 낸다
function loadPrompt(userAgent = `${ANDROID} Chrome/143.0.0.0 Mobile Safari/537.36`) {
  const window = new EventTarget();
  const device = loadModule("lib/device", { navigator: { userAgent, maxTouchPoints: 5 }, window });
  const prompt = loadModule("lib/install-prompt", { window }, { "@/lib/device": device });
  prompt.listenForInstallPrompt();
  const changes = [];
  prompt.subscribeCanInstall(() => changes.push(prompt.canInstall()));
  function signal({ outcome = "accepted", fail = false } = {}) {
    const event = new Event("beforeinstallprompt", { cancelable: true });
    event.opened = 0;
    event.prompt = async () => {
      event.opened += 1;
      if (fail) throw new Error("열 수 없음");
    };
    event.userChoice = Promise.resolve({ outcome });
    window.dispatchEvent(event);
    return event;
  }
  return { window, prompt, changes, signal };
}

test("신호를 받으면 설치 창을 한 번만 띄울 수 있다", async () => {
  const { prompt, changes, signal } = loadPrompt();
  assert.equal(prompt.canInstall(), false);
  assert.equal(await prompt.openInstallDialog(), false);

  const event = signal();
  assert.equal(event.defaultPrevented, true);
  assert.equal(prompt.canInstall(), true);
  assert.equal(await prompt.openInstallDialog(), true);
  assert.equal(prompt.canInstall(), false);
  assert.equal(await prompt.openInstallDialog(), false);
  assert.equal(event.opened, 1);
  assert.deepEqual(changes, [true, false]);
});

test("삼성 인터넷에서는 신호가 와도 설치 창을 띄울 수 없고, 다른 브라우저는 그대로 띄운다", async () => {
  const samsung = loadPrompt(SAMSUNG);
  const event = samsung.signal();
  // 브라우저가 스스로 띄우는 설치 안내는 그대로 막는다
  assert.equal(event.defaultPrevented, true);
  assert.equal(samsung.prompt.canInstall(), false);
  assert.equal(await samsung.prompt.openInstallDialog(), false);
  assert.equal(event.opened, 0);
  assert.deepEqual(samsung.changes, []);

  for (const name of ["", " EdgA/143.0.0.0", " Whale/3.0", " OPR/90.0"]) {
    const other = loadPrompt(`${ANDROID} Chrome/143.0.0.0 Mobile Safari/537.36${name}`);
    other.signal();
    assert.equal(other.prompt.canInstall(), true, name);
    assert.equal(await other.prompt.openInstallDialog(), true, name);
  }
});

test("취소하거나 열지 못하면 false고, 새 신호가 오면 다시 띄울 수 있다", async () => {
  const { window, prompt, signal } = loadPrompt();
  signal({ outcome: "dismissed" });
  const first = prompt.openInstallDialog();
  signal();
  assert.equal(await first, false);
  assert.equal(prompt.canInstall(), true);

  signal({ fail: true });
  const originalError = console.error;
  console.error = () => {};
  try {
    assert.equal(await prompt.openInstallDialog(), false);
  } finally {
    console.error = originalError;
  }
  assert.equal(prompt.canInstall(), false);

  signal();
  window.dispatchEvent(new Event("appinstalled"));
  assert.equal(prompt.canInstall(), false);
});
