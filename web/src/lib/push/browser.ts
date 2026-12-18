// 이 기기의 알림을 켜고 끈다 (NOTI-3). 화면 코드에서 쓴다.
// 첫 재료 안내(push-prompt.tsx)와 알림 설정 화면(MY-2)이 같이 쓴다. 로그아웃과 탈퇴(MY-4) 뒤에는 cutPushAfterLogout만 쓴다.

import { isInstalledApp, isIos } from "@/lib/device";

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

/** denied: 거절함(앱에서 다시 물을 수 없다). dismissed: 고르지 않고 허용 창을 닫음 */
export type TurnOnResult = "on" | "denied" | "dismissed" | "failed";

/** 알림 켜기. 허용 창은 사용자가 버튼을 눌렀을 때만 뜨므로 누름 처리 안에서 바로 부른다 */
export async function turnOnPush(): Promise<TurnOnResult> {
  if (!isPushSupported()) return "failed";
  try {
    const permission = await Notification.requestPermission();
    if (permission === "denied") return "denied";
    if (permission !== "granted") return "dismissed";

    // 다른 계정의 주소를 정리하는 중이면 끝난 뒤에 켠다. 겹치면 방금 켠 주소를 지울 수 있다
    await checking;
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) throw new Error("서비스 워커가 등록되지 않음");
    await navigator.serviceWorker.ready;

    const subscription = await subscribe(registration);
    const response = await request("POST", API, subscription).catch(() => null);
    if (response?.ok) {
      rememberDeclined(false);
      return "on";
    }
    // 서버에 저장하지 못했으면(오프라인 포함) 브라우저 쪽도 되돌린다. 켜진 것처럼 남지 않게 한다
    console.error("알림 켜기: 기기 저장 실패", response?.status ?? "연결 안 됨");
    await subscription.unsubscribe();
    return "failed";
  } catch (error) {
    console.error("알림 켜기 실패", error);
    return "failed";
  }
}

async function subscribe(registration: ServiceWorkerRegistration): Promise<PushSubscription> {
  const options = { userVisibleOnly: true, applicationServerKey: decodeKey(PUBLIC_KEY!) };
  try {
    return await registration.pushManager.subscribe(options);
  } catch (error) {
    // 예전 공개 키로 켜 둔 주소가 남아 있으면 거절된다. 지우고 새 키로 다시 켠다
    const old = await registration.pushManager.getSubscription();
    if (!old) throw error;
    await old.unsubscribe();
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
