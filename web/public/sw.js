// 서비스 워커 (NOTI-2). 앱을 닫아도 브라우저가 따로 돌릴 수 있는 파일이다. 파일은 이것 하나만 둔다.
// 등록은 src/components/service-worker-register.tsx가 한다.
//
// - 화면 저장(오프라인)은 하지 않는다. 그래서 fetch를 다루지 않고, 화면은 늘 서버에서 새로 받는다.
// - 알림 받기(push)와 알림 누름(notificationclick) 처리는 NOTI-3에서 여기에 더한다.

// 이 파일이 바뀌면 열려 있는 앱이 모두 닫히기를 기다리지 않고 바로 새 파일로 바꾼다.
self.addEventListener("install", () => {
  self.skipWaiting();
});
