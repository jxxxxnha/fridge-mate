// 알림 한 통 보내기 (NOTI-3). 예약 발송(NOTI-5)도 이 함수를 쓴다.
// 비밀 키(VAPID_PRIVATE_KEY)를 쓰는 곳은 이 파일 하나뿐이다.
// 아래 "server-only" 때문에 화면 코드에서 불러오면 빌드가 실패한다.

import "server-only";

import { sendNotification } from "web-push";

import { isPushEndpoint, type PushPayload, type PushTarget } from "./types";

/** gone: 기기 주소가 더는 없다 (앱을 지웠거나 알림을 껐다). 알림 서버의 주소가 아닐 때도 gone이다. push_subscriptions에서 그 행을 지우면 된다 */
export type SendPushResult = "sent" | "gone" | "failed" | "uncertain";

// 기기가 꺼져 있으면 알림 서버가 이만큼 들고 있다가 버린다. 하루 한 번 보내므로 지난 알림이 쌓여 오지 않게 하루로 둔다.
const TTL_SECONDS = 24 * 60 * 60;
const TIMEOUT_MS = 10_000;

export async function sendPush(target: PushTarget, payload: PushPayload): Promise<SendPushResult> {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  if (!publicKey || !privateKey || !subject) {
    console.error("알림 보내기: VAPID 환경 변수가 없음");
    return "failed";
  }

  // 저장할 때도 확인하지만 표의 값을 그대로 믿지 않고 보내기 직전에 다시 본다 (BETA-5).
  // 알림 서버가 아닌 주소로는 요청을 보내지 않고, 부른 쪽이 그 행을 지우게 한다
  if (!isPushEndpoint(target.endpoint)) {
    console.error("알림 보내기: 알림 서버의 주소가 아님");
    return "gone";
  }

  try {
    await sendNotification(
      { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
      JSON.stringify(payload),
      { vapidDetails: { subject, publicKey, privateKey }, TTL: TTL_SECONDS, timeout: TIMEOUT_MS },
    );
    return "sent";
  } catch (error) {
    const status = (error as { statusCode?: unknown } | null)?.statusCode;
    if (status === 404 || status === 410) return "gone";
    // 기기 주소를 아는 사람은 그 기기를 가리킬 수 있어서 기록하지 않는다
    console.error("알림 보내기 실패:", status ?? (error instanceof Error ? error.name : "알 수 없는 오류"));
    // 응답이 없으면 서버가 받았는지 알 수 없다.
    return status == null ? "uncertain" : "failed";
  }
}
