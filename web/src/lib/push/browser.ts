// 이 기기의 알림을 켜고 끈다 (NOTI-3). 화면 코드에서 쓴다.
// 첫 재료 안내(push-prompt.tsx)와 알림 설정 화면(MY-2)이 같이 쓴다. 로그아웃과 탈퇴(MY-4) 뒤에는 cutPushAfterLogout만 쓴다.

import { isInstalledApp, isIos, isSamsungInternet } from "@/lib/device";

const PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
const API = "/api/push-subscriptions";

// 이 기기에서 알림을 받지 않기로 했는지 적어 두는 이름
const DECLINED_KEY = "fridgeMatePushDeclined";

// 이 기기에서 마지막으로 한 일을 적어 두는 이름. 브라우저의 알림 구독은 모든 탭이 같이 쓰므로, 탭마다 따로인 변수가 아니라 여기에 적는다
const LAST_KEY = "fridgeMatePushLast";
/**
 * - trying: 켜기를 눌렀고, 서버에 저장된 것은 아직 확인하지 못했다
 * - on: 서버에 저장했다
 * - off: 끄기, 받지 않기, 로그아웃, 탈퇴, 새 로그인. 켜는 중이던 일은 이것을 보고 멈춘다
 */
type LastAction = "trying" | "on" | "off";
/** 저장소가 막힌 브라우저에서 대신 쓰는 값. 이때는 다른 탭의 일을 알 수 없다 */
let lastInThisTab: LastAction | null = null;

// 켜는 일은 이 이름의 잠금을 같이 쥐고(shared), 구독을 해제하는 확인은 혼자 쥔다.
// 그래서 어느 탭이든 켜는 중이면, 아직 저장되지 않은 구독을 다른 탭이 해제하지 않는다. 탭을 닫으면 저절로 풀린다
const LOCK = "fridgeMatePush";
/** 구독을 끄는 동안 잡는 잠금. 켜는 쪽은 이것이 풀린 뒤에 구독한다. 꺼지는 중인 구독을 켜진 것으로 보지 않기 위해서다 */
const OFF_LOCK = "fridgeMatePushOff";

function request(method: "POST" | "DELETE", path: string, body: unknown): Promise<Response> {
  return fetch(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * 이 브라우저에서 알림을 켤 수 있는지.
 * 아이폰은 홈 화면에 추가한 앱에서만 true다. 공개 키가 없는 환경에서도 false다. 켜기에 실패할 안내를 띄우지 않기 위해서다.
 */
export function isPushSupported(): boolean {
  return (
    Boolean(PUBLIC_KEY) &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

// navigator.serviceWorker.ready는 등록이 안 된 브라우저에서 영원히 기다리므로 쓰지 않는다
async function currentSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

function hasDeclined(): boolean {
  try {
    return localStorage.getItem(DECLINED_KEY) !== null;
  } catch {
    // 저장소가 막힌 브라우저에서는 고른 것을 적어 둘 수 없다. 열 때마다 묻지 않게 이미 고른 것으로 친다
    return true;
  }
}

/** 이 기기에서 알림을 받지 않기로 했는지 적어 둔다. 적어 두면 알림을 켤지 다시 묻지 않는다 */
export function rememberDeclined(declined: boolean): void {
  if (declined) setLast("off");
  try {
    if (declined) localStorage.setItem(DECLINED_KEY, "1");
    else localStorage.removeItem(DECLINED_KEY);
  } catch {
    // 저장소가 막혀 있으면 hasDeclined()가 늘 true라서 적지 못해도 다시 묻지 않는다
  }
}

function getLast(): LastAction | null {
  try {
    return localStorage.getItem(LAST_KEY) as LastAction | null;
  } catch {
    return lastInThisTab;
  }
}

const turnedOnListeners = new Set<() => void>();

function setLast(next: LastAction): void {
  const before = getLast();
  lastInThisTab = next;
  try {
    localStorage.setItem(LAST_KEY, next);
  } catch {
    // 위에 적은 lastInThisTab을 쓴다
  }
  if (next === "on" && before !== "on") turnedOnListeners.forEach((listener) => listener());
}

/**
 * 이 기기의 알림이 켜질 때마다 부른다. 돌려준 함수를 부르면 그만둔다.
 * 30초가 지나 실패로 알린 켜기가 뒤늦게 성공했거나 다른 탭에서 켰을 때, 화면을 실제 상태에 맞추는 데 쓴다
 */
export function onPushTurnedOn(listener: () => void): () => void {
  // storage는 다른 탭에서 바꿨을 때만 온다
  const onStorage = (event: StorageEvent) => {
    if (event.key === LAST_KEY && event.newValue === "on") listener();
  };
  turnedOnListeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    turnedOnListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** 켜는 중이던 일을 모든 탭에서 멈춘다. 로그인을 누를 때 부른다. 앞 계정이 켜던 알림이 새 계정에 켜지지 않게 한다 */
export function stopTurningOn(): void {
  setLast("off");
}

/**
 * 이 기기에서 알림을 켤지 물어야 하는지.
 * 허용했는데 알림이 꺼져 있을 때도 묻는다. 로그아웃했다가 다시 로그인했거나 다른 계정으로 로그인한 경우다.
 * 알림을 쓸 수 없는 브라우저(홈 화면에 추가하지 않은 아이폰 등), 차단한 기기, 받지 않기로 한 기기에서는 false다.
 */
export async function shouldAskPush(): Promise<boolean> {
  if (!isPushSupported() || Notification.permission === "denied" || hasDeclined()) return false;
  if (Notification.permission === "default") return true;
  try {
    // 다른 계정의 주소가 남아 있으면 꺼진 것으로 나온다. 확인하다가 직접 끈 것을 알게 될 수 있어서 다시 본다
    return (await getPushState()) === "off" && !hasDeclined();
  } catch (error) {
    console.error("알림: 켜져 있는지 확인 실패", error);
    return false;
  }
}

/** 이 기기의 알림 주소. 알림을 켜지 않았거나 읽지 못하면 null. 로그아웃할 때 서버에 넘긴다 */
export async function getPushEndpoint(): Promise<string | null> {
  try {
    return (await currentSubscription())?.endpoint ?? null;
  } catch (error) {
    console.error("알림: 기기 주소 읽기 실패", error);
    return null;
  }
}

/**
 * 알림 설정 화면(MY-2)이 보여 줄 이 기기의 상태.
 * - blocked: 허용 창에서 차단했다. 앱에서 다시 물을 수 없고 휴대폰이나 브라우저 설정에서만 바꿀 수 있다
 * - needs-install: 홈 화면에 추가하지 않은 아이폰
 * - unsupported: 그 밖에 알림을 쓸 수 없는 브라우저 (카카오톡 안의 브라우저 등)
 */
export type PushState = "on" | "off" | "blocked" | "needs-install" | "unsupported";

export async function getPushState(): Promise<PushState> {
  if (!isPushSupported()) return isIos() && !isInstalledApp() ? "needs-install" : "unsupported";
  if (Notification.permission === "denied") return "blocked";
  // 브라우저에는 켜져 있어도 서버에서 지워졌을 수 있다 (다른 기기에서 [모든 기기 끄기]). 맞춘 다음에 읽는다
  const checked = await dropOthersSubscription();
  if (checked !== "unknown") return checked;
  // 확인하지 못하면(오프라인 등) 브라우저를 믿는다. 켜다가 저장을 확인하지 못한 것만 꺼진 것으로 본다
  return getLast() === "trying" || (await getPushEndpoint()) === null ? "off" : "on";
}

/** 알림을 켠 본인의 다른 기기가 있는지. 이 기기가 꺼져 있어도 된다. 확인하지 못하면 오류를 던진다 */
export async function hasOtherDevices(): Promise<boolean> {
  const response = await request("POST", `${API}/check`, { endpoint: await getPushEndpoint() });
  if (!response.ok) throw new Error(`다른 기기 확인 실패 (${response.status})`);
  return ((await response.json()) as { others: boolean }).others;
}

/** 허용 창의 답과, 그 뒤의 켜는 일을 각각 이만큼만 기다린다. 삼성 인터넷은 허용 창을 띄우지 않고 끝없이 기다리게 할 때가 있다 */
const LIMIT_MS = 30_000;

/**
 * - denied: 거절함(앱에서 다시 물을 수 없다)
 * - dismissed: 고르지 않고 허용 창을 닫음. 안드로이드 Chrome은 허용 창이 저절로 닫히기도 한다
 * - ask-timeout: 허용 창의 답이 오지 않음
 * - setup-timeout: 허용했는데 켜는 일이 끝나지 않음
 * - stopped: 켜는 사이 다른 탭에서 끄거나 받지 않기로 하거나 로그아웃함
 *
 * 두 timeout은 기다리기만 멈춘 것이고 켜는 일은 계속된다. 뒤늦게 성공하면 켜 두고 onPushTurnedOn으로 알린다
 */
export type TurnOnResult = "on" | "denied" | "dismissed" | "ask-timeout" | "setup-timeout" | "stopped" | "failed";

/** 켜지 못한 까닭과 할 일 한 줄. 켜졌거나 거절했거나 다른 탭에서 껐으면 null이다. 안내 창과 알림 설정이 같이 쓴다 */
export function getTurnOnNotice(result: TurnOnResult): string | null {
  const timedOut = result === "ask-timeout" || result === "setup-timeout";
  if (timedOut && isSamsungInternet()) return "삼성 인터넷에서 켜기 실패 · Chrome으로 열어 설치한 뒤 켜기";
  if (result === "ask-timeout" || result === "dismissed") return "허용 안 됨 · 허용 창에서 '허용'을 누르고 다시 켜기";
  return result === "setup-timeout" || result === "failed" ? "알림 켜기 실패" : null;
}

/** 알림 켜기. 허용 창은 사용자가 버튼을 눌렀을 때만 뜨므로 누름 처리 안에서 바로 부른다 */
export async function turnOnPush(): Promise<TurnOnResult> {
  if (!isPushSupported()) return "failed";
  setLast("trying");
  try {
    // 허용 창을 띄우는 일이라 이 앞에서 기다리지 않는다
    const asking = askPermission();
    const answer = await withLimit(asking);
    // 답은 못 받았어도 그사이 골랐을 수 있다
    const permission = answer ?? Notification.permission;
    if (permission === "denied") return "denied";
    if (answer === "default") return "dismissed";
    if (permission === "default") {
      void turnOnAfterLateAnswer(asking);
      return "ask-timeout";
    }
  } catch (error) {
    console.error("알림 켜기: 허용 묻기 실패", error);
    return "failed";
  }

  const result = await withLimit(subscribeAndSave());
  if (result !== null) return result;
  // 앞서 누른 켜기나 다른 탭이 그사이 켰을 수 있다
  const last = getLast();
  if (last === "on") return "on";
  if (last === "off") return "stopped";
  console.error("알림 켜기: 시간 초과");
  return "setup-timeout";
}

/** 알림을 허용할지 묻는다. 이미 고른 기기에는 묻지 않는다 */
async function askPermission(): Promise<NotificationPermission> {
  const { permission } = Notification;
  return permission === "default" ? Notification.requestPermission() : permission;
}

/** 멈췄다고 알린 뒤에 허용을 누르면 이어서 켠다. 그사이 켜졌거나 껐으면 두고 끝낸다 */
async function turnOnAfterLateAnswer(asking: Promise<NotificationPermission>): Promise<void> {
  try {
    if ((await asking) === "granted" && getLast() === "trying") await subscribeAndSave();
  } catch (error) {
    console.error("알림 켜기: 허용 묻기 실패", error);
  }
}

/** LIMIT_MS까지만 기다린다. 그 안에 끝나지 않으면 null이다. 기다리던 일은 멈추지 않고 계속된다 */
async function withLimit<T>(work: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), LIMIT_MS);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/** 어느 탭에서든 끄는 중이면 끝날 때까지 기다린다 */
function waitForTurnOff(): Promise<void> {
  return navigator.locks.request(OFF_LOCK, { mode: "shared" }, () => {});
}

/** 구독하고 서버에 저장한다. 오류를 던지지 않는다 */
async function subscribeAndSave(): Promise<TurnOnResult> {
  try {
    // 다른 계정의 주소를 정리하는 중이면 끝난 뒤에 켠다. 겹치면 방금 켠 주소를 지울 수 있다
    const result = await navigator.locks.request(LOCK, { mode: "shared" }, subscribeAndSaveLocked);
    if (result !== "failed") return result;
  } catch (error) {
    console.error("알림 켜기 실패", error);
  }
  // 저장하지 못한 구독이 켜진 것처럼 남지 않게 맞춘다. 다른 탭이 켜 둔 것이거나 응답만 못 받은 것이면 켜져 있다
  if ((await dropOthersSubscription()) === "on") return "on";
  return getLast() === "off" ? "stopped" : "failed";
}

async function subscribeAndSaveLocked(): Promise<"on" | "stopped" | "failed"> {
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) throw new Error("서비스 워커가 등록되지 않음");
  await navigator.serviceWorker.ready;
  await waitForTurnOff();
  if (getLast() === "off") return "stopped";

  const subscription = await subscribe(registration);
  const { endpoint } = subscription;
  if (getLast() === "off") {
    await dropStopped(endpoint);
    return "stopped";
  }

  const response = await request("POST", API, subscription).catch(() => null);
  await waitForTurnOff();
  const current = await currentSubscription().catch(() => null);
  // 여기부터 markOn까지는 기다리는 일이 없어서, 그사이 다른 탭에서 끈 것을 덮어쓰지 않는다
  if (getLast() === "off") {
    await dropStopped(endpoint);
    // 응답이 실패여도 서버에는 저장됐을 수 있다
    await forgetEndpoint(endpoint);
    return "stopped";
  }
  if (!response?.ok) {
    console.error("알림 켜기: 기기 저장 실패", response?.status ?? "연결 안 됨");
    return "failed";
  }
  if (current?.endpoint !== endpoint) {
    // 저장하는 사이 껐다가 다시 켜서 주소가 바뀌었다. 쓰지 않는 주소를 서버에 남기지 않는다
    await forgetEndpoint(endpoint);
    return "failed";
  }
  markOn();
  return "on";
}

function markOn(): void {
  rememberDeclined(false);
  setLast("on");
}

/** 켜는 사이 껐으면 방금 만든 구독을 해제한다. 실패해도 서버에 없으니 알림은 오지 않고, 다음에 앱을 열 때 정리된다 */
async function dropStopped(endpoint: string): Promise<void> {
  try {
    await navigator.locks.request(OFF_LOCK, async () => {
      const subscription = await currentSubscription();
      // 그사이 다시 켜기를 눌렀으면 그쪽이 쓴다
      if (subscription?.endpoint === endpoint && getLast() === "off") await subscription.unsubscribe();
    });
  } catch (error) {
    console.error("알림 켜기: 멈춘 구독 해제 실패", error);
  }
}

/** 서버에서 지우기를 시도하는 횟수와 그 사이 간격 */
const FORGET_TRIES = 3;
const FORGET_RETRY_MS = 2000;

/** 쓰지 않는 기기 주소를 서버에서 지운다. 남으면 다른 기기가 켜져 있는 것으로 보인다. 끝내 지우지 못한 행은 다음 발송 때 없는 주소로 지워진다 */
async function forgetEndpoint(endpoint: string): Promise<void> {
  for (let tried = 1; tried <= FORGET_TRIES; tried++) {
    // 그사이 다시 켜서 이 주소를 쓰고 있으면 지우지 않는다
    if (getLast() !== "off" && (await currentSubscription())?.endpoint === endpoint) return;
    const response = await request("DELETE", API, { endpoint }).catch(() => null);
    if (response?.ok) return;
    console.error("알림 켜기: 쓰지 않는 기기 주소 지우기 실패", response?.status ?? "연결 안 됨");
    // 로그인이 풀렸으면 다시 해도 같다
    if (response?.status === 401) return;
    if (tried < FORGET_TRIES) await new Promise((resolve) => setTimeout(resolve, FORGET_RETRY_MS));
  }
}

async function subscribe(registration: ServiceWorkerRegistration): Promise<PushSubscription> {
  const key = decodeKey(PUBLIC_KEY!);
  const options = { userVisibleOnly: true, applicationServerKey: key };
  try {
    return await registration.pushManager.subscribe(options);
  } catch (error) {
    // 예전 공개 키로 켜 둔 주소가 남아 있으면 거절된다. 지우고 새 키로 다시 켠다
    const old = await registration.pushManager.getSubscription();
    // 지금 키로 켠 것이면 그사이 다른 탭이 켠 것이라 해제하지 않는다
    if (!old || hasKey(old, key)) throw error;
    await old.unsubscribe();
    return registration.pushManager.subscribe(options);
  }
}

function hasKey(subscription: PushSubscription, key: Uint8Array): boolean {
  const used = subscription.options?.applicationServerKey;
  return Boolean(used) && String(new Uint8Array(used!)) === String(key);
}

// 글자로 된 공개 키를 브라우저가 받는 바이트로 바꾼다
function decodeKey(key: string): Uint8Array<ArrayBuffer> {
  const base64 = key.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

/**
 * 알림 끄기. 서버에서 이 기기를 지운 뒤 브라우저 쪽도 끈다. 실패하면 false고 켜진 채로 남는다.
 * allDevices면 서버에서 본인의 모든 기기를 지운다. 다른 기기의 브라우저 쪽은 그 기기에서 앱을 열 때 꺼진다 (dropOthersSubscription).
 * 사용자가 직접 끈 것이니 알림을 켤지 다시 묻지 않게 적어 둔다
 */
export async function turnOffPush({ allDevices = false } = {}): Promise<boolean> {
  // 앞서 누른 켜기가 뒤에서 아직 끝나지 않았으면 그것도 멈춘다
  const before = getLast();
  setLast("off");
  try {
    await navigator.locks.request(OFF_LOCK, async () => {
      const subscription = await currentSubscription();
      if (subscription || allDevices) {
        const response = await request("DELETE", API, allDevices ? { all: true } : { endpoint: subscription?.endpoint }).catch(() => null);
        if (!response?.ok) {
          if (getLast() === "off") setLast(before ?? "on");
          throw new Error(`지우기 실패 (${response?.status ?? "연결 안 됨"})`);
        }
        await subscription?.unsubscribe();
      }
      // 끄는 사이 다른 탭에서 다시 켜기를 눌렀으면 그쪽을 멈추지 않는다
      if (getLast() === "off") rememberDeclined(true);
    });
    return true;
  } catch (error) {
    console.error("알림 끄기 실패", error);
    return false;
  }
}

/**
 * 로그아웃한 뒤 브라우저 쪽 알림을 끈다. 서버의 행은 signOut이 지우는데, 그게 실패했어도 이 기기로 알림이 오지 않게 한다.
 * 알림을 받지 않기로 한 것은 아니라서, 다시 로그인하면 켤지 다시 묻는다.
 * 탈퇴한 뒤에도 쓴다 (MY-4). 서버의 행은 계정과 함께 지워졌고, 같은 기기로 다시 가입한 계정이 앞 계정의 구독을 쓰지 않게 바로 끈다
 */
export async function cutPushAfterLogout(): Promise<void> {
  // 아직 끝나지 않은 켜기가 로그아웃한 뒤에 켜지지 않게 한다
  setLast("off");
  try {
    await (await currentSubscription())?.unsubscribe();
  } catch (error) {
    // 남아 있어도 다시 로그인하면 dropOthersSubscription이 끈다
    console.error("로그아웃: 이 기기의 알림 끄기 실패", error);
  }
}

/**
 * 이 기기의 알림이 지금 로그인한 사람의 것으로 서버에 있는지 확인하고, 아니면 끈다. 확인하지 못하면 그대로 두고 unknown이다.
 * 로그아웃하지 않고 다른 계정으로 로그인하면 앞사람의 알림이 계속 오기 때문이다. 앞사람의 행은 서버가 지운다.
 * 다른 기기에서 [모든 기기 끄기]를 했으면 직접 끈 것이니, 알림을 켤지 다시 묻지 않게 적어 둔다.
 */
export async function dropOthersSubscription(): Promise<"on" | "off" | "unknown"> {
  try {
    // 어느 탭에서든 켜는 중이면 잠금을 얻지 못한다(null). 그때는 상태만 보고 해제하지 않는다. 켜는 쪽이 끝낸 뒤에 맞춘다
    return await navigator.locks.request(LOCK, { ifAvailable: true }, (lock) => checkSubscription(lock !== null));
  } catch (error) {
    console.error("알림: 기기 주소 확인 실패", error);
    return "unknown";
  }
}

async function checkSubscription(canDrop: boolean): Promise<"on" | "off" | "unknown"> {
  const subscription = await currentSubscription();
  if (!subscription) return "off";
  const response = await request("POST", `${API}/check`, { endpoint: subscription.endpoint });
  // 확인하지 못했으면(오프라인, 로그인 풀림) 그대로 둔다
  if (!response.ok) return "unknown";
  const { mine, turnedOff } = (await response.json()) as { mine: boolean; turnedOff: boolean };
  const last = getLast();
  if (mine) {
    // 켜는 중이 아닌데 off면, 로그아웃하지 않고 같은 계정으로 다시 로그인한 것이다
    if (last === "trying" || (last === "off" && canDrop)) markOn();
    return "on";
  }
  // 켜다가 저장하지 못한 것(trying)이나 로그아웃한 것(off)은 다른 기기에서 끈 것이 아니다
  if (turnedOff && last !== "trying" && last !== "off") rememberDeclined(true);
  if (canDrop) {
    // 해제하지 못해도 서버에 없으니 알림은 오지 않는다. 다음에 확인할 때 다시 해제한다
    await subscription.unsubscribe().catch((error) => console.error("알림: 구독 해제 실패", error));
  }
  return "off";
}
