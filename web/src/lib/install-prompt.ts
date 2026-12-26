// 안드로이드 브라우저의 설치 창 (NOTI-6).
// 브라우저는 설치를 허락할 때 beforeinstallprompt 신호를 한 번 보낸다. 받아 두었다가 [추가]를 누르면 설치 창을 띄운다.
// 이미 설치했거나, 앱을 처음 열어 아직 거의 쓰지 않았으면 신호가 오지 않는다. 아이폰에는 이 기능이 없다.

import { isSamsungInternet } from "@/lib/device";

type InstallPromptEvent = Event & {
  prompt(): Promise<unknown>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

let waiting: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function setWaiting(next: InstallPromptEvent | null): void {
  waiting = next;
  listeners.forEach((listener) => listener());
}

/** 신호를 받기 시작한다. 화면이 그려지기 전에 올 수도 있어서 instrumentation-client.ts가 가장 먼저 부른다 */
export function listenForInstallPrompt(): void {
  window.addEventListener("beforeinstallprompt", (event) => {
    // 브라우저가 스스로 띄우는 설치 안내를 막는다. 우리 안내와 겹치지 않게 한다
    event.preventDefault();
    // 삼성 인터넷으로 추가한 앱은 알림이 켜지지 않을 수 있어서 신호를 쓰지 않는다. 대신 Chrome으로 옮기게 안내한다 (install-guide.ts)
    if (isSamsungInternet()) return;
    setWaiting(event as InstallPromptEvent);
  });
  window.addEventListener("appinstalled", () => setWaiting(null));
}

/** 지금 설치 창을 띄울 수 있는지 */
export function canInstall(): boolean {
  return waiting !== null;
}

/** canInstall이 바뀔 때마다 부른다. 돌려준 함수를 부르면 그만둔다 */
export function subscribeCanInstall(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 설치 창을 띄우고, 설치를 골랐으면 true. 버튼을 눌렀을 때만 뜨므로 누름 처리 안에서 바로 부른다 */
export async function openInstallDialog(): Promise<boolean> {
  const event = waiting;
  if (!event) return false;
  try {
    await event.prompt();
    return (await event.userChoice).outcome === "accepted";
  } catch (error) {
    console.error("홈 화면 추가: 설치 창 열기 실패", error);
    return false;
  } finally {
    // 신호 하나로는 한 번만 띄울 수 있다. 그 사이 새 신호가 왔으면 남겨 둔다
    if (waiting === event) setWaiting(null);
  }
}
