// 이 기기의 알림을 켜고 끈다 (NOTI-3). 화면 코드에서 쓴다.
// 첫 재료 안내(push-prompt.tsx)와 알림 설정 화면(MY-2)이 같이 쓴다. 로그아웃과 탈퇴(MY-4) 뒤에는 cutPushAfterLogout만 쓴다.

import { isInstalledApp, isIos, isSamsungInternet } from "@/lib/device";

const PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
const API = "/api/push-subscriptions";

// 이 기기에서 알림을 받지 않기로 했는지 적어 두는 이름
const DECLINED_KEY = "fridgeMatePushDeclined";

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
  try {
    if (declined) localStorage.setItem(DECLINED_KEY, "1");
    else localStorage.removeItem(DECLINED_KEY);
  } catch {
    // 저장소가 막혀 있으면 hasDeclined()가 늘 true라서 적지 못해도 다시 묻지 않는다
  }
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
    // 다른 계정의 주소를 정리하는 중이면 끝난 뒤에 본다
    await checking;
    return (await currentSubscription()) === null;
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
  await dropOthersSubscription();
  return (await getPushEndpoint()) === null ? "off" : "on";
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
 */
export type TurnOnResult = "on" | "denied" | "dismissed" | "ask-timeout" | "setup-timeout" | "failed";

/** 켜지 못한 까닭과 할 일 한 줄. 켜졌거나 거절했으면 null이다. 안내 창과 알림 설정이 같이 쓴다 */
export function getTurnOnNotice(result: TurnOnResult): string | null {
  const timedOut = result === "ask-timeout" || result === "setup-timeout";
  if (timedOut && isSamsungInternet()) return "삼성 인터넷에서 켜기 실패 · Chrome으로 열어 설치한 뒤 켜기";
  if (result === "ask-timeout" || result === "dismissed") return "허용 안 됨 · 허용 창에서 '허용'을 누르고 다시 켜기";
  return result === "setup-timeout" || result === "failed" ? "알림 켜기 실패" : null;
}

/** 한 번의 켜기. late면 시간이 지나 화면에는 이미 실패로 알렸다. 그 뒤에 끝난 일은 되돌린다 */
type Attempt = { late: boolean; result?: Promise<TurnOnResult> };

/** 지금 켜는 중인 것 */
let running: Attempt | null = null;
/** 이 화면에서 켜서 서버에 저장한 기기 주소 */
let saved: string | null = null;
/** 켜다가 만들었지만 서버에 저장하지 않은 기기 주소 */
const unsaved = new Set<string>();
/** 저장하지 않은 주소를 브라우저에서 지우는 일 */
let cleaning: Promise<void> | null = null;

/** 알림 켜기. 허용 창은 사용자가 버튼을 눌렀을 때만 뜨므로 누름 처리 안에서 바로 부른다 */
export async function turnOnPush(): Promise<TurnOnResult> {
  if (!isPushSupported()) return "failed";
  try {
    // 허용 창을 띄우는 일이라 이 앞에서 기다리지 않는다
    const permission = await askPermission();
    if (permission === "denied") return "denied";
    if (permission !== "granted") return permission === "default" ? "dismissed" : "ask-timeout";
  } catch (error) {
    console.error("알림 켜기: 허용 묻기 실패", error);
    return "failed";
  }
  // 다른 화면에서 이미 켜는 중이면 그 결과를 같이 기다린다
  return running?.result ?? setUp();
}

/** 알림을 허용할지 묻는다. 이미 고른 기기에는 묻지 않는다. 답이 오지 않으면 null */
async function askPermission(): Promise<NotificationPermission | null> {
  const before = Notification.permission;
  if (before !== "default") return before;
  const answer = await withLimit(Notification.requestPermission());
  if (answer !== null) return answer;
  // 답은 못 받았어도 그사이 골랐을 수 있다
  const after = Notification.permission;
  return after === "default" ? null : after;
}

/** LIMIT_MS까지만 기다린다. 그 안에 끝나지 않으면 onLimit을 부르고 null이다. 기다리던 일은 멈추지 않고 계속된다 */
async function withLimit<T>(work: Promise<T>, onLimit?: () => void): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      onLimit?.();
      resolve(null);
    }, LIMIT_MS);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}

function setUp(): Promise<TurnOnResult> {
  const attempt: Attempt = { late: false };
  running = attempt;
  attempt.result = (async () => {
    try {
      const result = await withLimit(subscribeAndSave(attempt), () => { attempt.late = true; });
      if (result !== null) return result;
      console.error("알림 켜기: 시간 초과");
      void dropUnsaved(attempt);
      return "setup-timeout";
    } catch (error) {
      console.error("알림 켜기 실패", error);
      void dropUnsaved(attempt);
      return "failed";
    } finally {
      running = null;
    }
  })();
  return attempt.result;
}

async function subscribeAndSave(attempt: Attempt): Promise<TurnOnResult> {
  // 다른 계정의 주소를 정리하는 중이면 끝난 뒤에 켠다. 겹치면 방금 켠 주소를 지울 수 있다
  await checking;
  await cleaning;
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) throw new Error("서비스 워커가 등록되지 않음");
  await navigator.serviceWorker.ready;
  if (attempt.late) return "setup-timeout";

  const subscription = await subscribe(registration, attempt);
  const { endpoint } = subscription;
  if (attempt.late) {
    // 다시 눌러 켠 것과 같은 주소면 이미 저장했으니 그대로 둔다
    if (endpoint !== saved) unsaved.add(endpoint);
    await dropUnsaved(attempt);
    return "setup-timeout";
  }
  saved = null;
  unsaved.add(endpoint);

  const response = await request("POST", API, subscription).catch(() => null);
  if (attempt.late) {
    if (response?.ok) await forgetLateSave(endpoint);
    return "setup-timeout";
  }
  if (response?.ok) {
    saved = endpoint;
    unsaved.delete(endpoint);
    rememberDeclined(false);
    return "on";
  }
  // 서버에 저장하지 못했으면(오프라인 포함) 브라우저 쪽도 되돌린다. 켜진 것처럼 남지 않게 한다
  console.error("알림 켜기: 기기 저장 실패", response?.status ?? "연결 안 됨");
  await dropUnsaved(attempt);
  return "failed";
}

/** 켜다가 만들었지만 서버에 저장하지 않은 주소가 브라우저에 남아 있으면 지운다 */
function dropUnsaved(attempt: Attempt): Promise<void> {
  cleaning = (async () => {
    const subscription = await currentSubscription();
    if (!subscription || !unsaved.has(subscription.endpoint)) return;
    // 다시 눌러 켜는 중이면 그쪽이 이 주소를 이어서 쓰거나, 켜지 못했을 때 지운다
    if (running && running !== attempt) return;
    await subscription.unsubscribe();
    unsaved.delete(subscription.endpoint);
  })().catch((error) => {
    console.error("알림 켜기: 저장하지 않은 기기 주소 지우기 실패", error);
  });
  return cleaning;
}

/** 시간이 지난 뒤에야 서버에 저장된 주소를 지운다. 브라우저에서는 이미 지웠다. 다시 눌러 켠 것이 같은 주소를 쓰고 있으면 둔다 */
async function forgetLateSave(endpoint: string): Promise<void> {
  await cleaning;
  if ((await currentSubscription())?.endpoint === endpoint) return;
  await request("DELETE", API, { endpoint });
}

async function subscribe(registration: ServiceWorkerRegistration, attempt: Attempt): Promise<PushSubscription> {
  const options = { userVisibleOnly: true, applicationServerKey: decodeKey(PUBLIC_KEY!) };
  try {
    return await registration.pushManager.subscribe(options);
  } catch (error) {
    // 예전 공개 키로 켜 둔 주소가 남아 있으면 거절된다. 지우고 새 키로 다시 켠다
    const old = await registration.pushManager.getSubscription();
    // 시간이 지났으면 남아 있는 것은 다시 눌러 새로 켠 주소일 수 있다
    if (!old || attempt.late) throw error;
    await old.unsubscribe();
    if (attempt.late) throw error;
    return registration.pushManager.subscribe(options);
  }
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
  try {
    const subscription = await currentSubscription();
    if (subscription || allDevices) {
      const response = await request("DELETE", API, allDevices ? { all: true } : { endpoint: subscription?.endpoint });
      if (!response.ok) throw new Error(`지우기 실패 (${response.status})`);
      await subscription?.unsubscribe();
    }
    rememberDeclined(true);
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
  try {
    await (await currentSubscription())?.unsubscribe();
  } catch (error) {
    // 남아 있어도 다시 로그인하면 dropOthersSubscription이 끈다
    console.error("로그아웃: 이 기기의 알림 끄기 실패", error);
  }
}

let checking: Promise<void> | null = null;

/**
 * 이 기기의 알림이 지금 로그인한 사람의 것이 아니거나 서버에서 지워졌으면 끈다.
 * 로그아웃하지 않고 다른 계정으로 로그인하면 앞사람의 알림이 계속 오기 때문이다. 앞사람의 행은 서버가 지운다.
 * 다른 기기에서 [모든 기기 끄기]를 했으면 직접 끈 것이니, 알림을 켤지 다시 묻지 않게 적어 둔다.
 */
export function dropOthersSubscription(): Promise<void> {
  checking = (async () => {
    const subscription = await currentSubscription();
    if (!subscription) return;
    const response = await request("POST", `${API}/check`, { endpoint: subscription.endpoint });
    // 확인하지 못했으면(오프라인, 로그인 풀림) 그대로 둔다
    if (!response.ok) return;
    const { mine, turnedOff } = (await response.json()) as { mine: boolean; turnedOff: boolean };
    if (mine) return;
    await subscription.unsubscribe();
    if (turnedOff) rememberDeclined(true);
  })().catch((error) => {
    console.error("알림: 기기 주소 확인 실패", error);
  });
  return checking;
}
