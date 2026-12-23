// 알림에서 화면, 서버, 예약 발송(NOTI-5)이 같이 쓰는 모양과 검사 (NOTI-3, Issue #144 경계 표).

/** 알림 한 통의 내용. 서비스 워커(public/sw.js)가 이 모양으로 받는다 */
export type PushPayload = {
  title: string;
  body: string;
  /** 누르면 열 앱 안 주소. 예: "/recipes" */
  url: string;
};

/** 알림 받을 기기. push_subscriptions 표의 세 칸과 같아서, 읽은 행을 그대로 넘기면 된다 */
export type PushTarget = {
  endpoint: string;
  p256dh: string;
  auth: string;
};

// 브라우저 회사가 운영하는 알림 서버. 서버가 이 주소로 요청을 보내므로 아무 주소나 받으면 안 된다.
const PUSH_HOSTS = [
  "fcm.googleapis.com", // 크롬, 삼성 인터넷
  "push.apple.com", // 사파리, 아이폰
  "push.services.mozilla.com", // 파이어폭스
  "notify.windows.com", // 윈도우 엣지
];

/** 기기 주소로 받아도 되는 값인지. 정해진 알림 서버의 https 주소만 받는다 */
export function isPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2048) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    url.port === "" &&
    PUSH_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))
  );
}

// 키는 길이가 정해져 있다 (p256dh 65바이트, auth 16바이트). 틀린 키를 저장하면 보낼 때마다 실패한다.
const P256DH = /^[A-Za-z0-9_-]{87}=?$/;
const AUTH = /^[A-Za-z0-9_-]{22}(==)?$/;

/** 브라우저의 PushSubscription JSON을 표에 넣을 모양으로 바꾼다. 양식이 틀리면 null */
export function parsePushSubscription(value: unknown): PushTarget | null {
  if (typeof value !== "object" || value === null) return null;
  const { endpoint, keys } = value as Record<string, unknown>;
  if (!isPushEndpoint(endpoint) || typeof keys !== "object" || keys === null) return null;
  const { p256dh, auth } = keys as Record<string, unknown>;
  if (typeof p256dh !== "string" || !P256DH.test(p256dh)) return null;
  if (typeof auth !== "string" || !AUTH.test(auth)) return null;
  return { endpoint, p256dh, auth };
}
