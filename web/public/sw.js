// 서비스 워커 (NOTI-2). 앱을 닫아도 브라우저가 따로 돌릴 수 있는 파일이다. 파일은 이것 하나만 둔다.
// 등록은 src/components/service-worker-register.tsx가 한다.
//
// - 화면 저장(오프라인)은 하지 않는다. 그래서 fetch를 다루지 않고, 화면은 늘 서버에서 새로 받는다.
// - 알림 받기(push)와 알림 누름(notificationclick)을 처리한다 (NOTI-3).

// 이 파일이 바뀌면 열려 있는 앱이 모두 닫히기를 기다리지 않고 바로 새 파일로 바꾼다.
self.addEventListener("install", () => {
  self.skipWaiting();
});

// 처음 등록하기 전에 열려 있던 앱 창도 바로 맡는다. 맡지 않은 창은 알림을 눌러도 움직일 수 없어서 새 창이 또 뜬다.
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

// 알림 받기. 내용은 { title, body, url }이다 (src/lib/push/types.ts의 PushPayload).
// 브라우저는 push를 받고 알림을 띄우지 않으면 알림 허용을 거둬 갈 수 있어서, 내용을 읽지 못해도 제목만 있는 알림을 띄운다.
self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data?.json() ?? {};
  } catch {
    // 내용이 JSON이 아니다. 아래 기본값으로 띄운다
  }
  event.waitUntil(
    self.registration.showNotification(payload.title || "소비기한 알림", {
      body: payload.body || undefined,
      icon: "/icons/icon-192.png",
      // 안드로이드 맨 위 줄에 뜨는 작은 그림. 모양만 쓰이고 색은 휴대폰이 정한다
      badge: "/icons/badge-96.png",
      data: { url: payload.url },
    }),
  );
});

// 알림 누름. 앱이 열려 있으면 그 창을 쓰고, 없으면 새로 연다.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(openApp(event.notification.data?.url));
});

async function openApp(path) {
  // 우리 앱 안의 주소만 연다
  let url = new URL("/", self.location.origin);
  try {
    const target = new URL(path, self.location.origin);
    if (target.origin === self.location.origin) url = target;
  } catch {
    // 주소가 없거나 틀리면 첫 화면을 연다
  }

  // 이 파일이 맡은 앱 창 중 마지막에 쓴 것 하나만 쓴다. 맡지 않은 창은 주소를 옮길 수 없다.
  // 알림을 한 번 누르면 창을 앞으로 가져오거나 새로 여는 것을 한 번만 할 수 있어서, focus를 여러 창에 부르지 않는다
  const [client] = await self.clients.matchAll({ type: "window" });
  if (client) {
    try {
      const focused = await client.focus();
      if (await focused.navigate(url.href)) return;
    } catch {
      // 창이 그사이 닫혔다. 새로 연다
    }
  }
  await self.clients.openWindow(url.href);
}
