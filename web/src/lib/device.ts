// 지금 쓰는 기기와 앱을 연 방법 (MY-2, NOTI-6). 화면 코드에서만 쓴다.

/** 아이폰, 아이패드인지. 아이패드는 자기를 맥이라고 알려 줘서 터치 화면인지로 가른다 */
export function isIos(): boolean {
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1)
  );
}

export function isAndroid(): boolean {
  return navigator.userAgent.includes("Android");
}

/** 안드로이드의 삼성 인터넷인지. 삼성 인터넷으로 홈 화면에 추가한 앱도 true다 */
export function isSamsungInternet(): boolean {
  return isAndroid() && navigator.userAgent.includes("SamsungBrowser/");
}

/** 홈 화면에 추가한 앱으로 열었는지. 브라우저 탭에서 열었으면 false. standalone은 아이폰에만 있는 값이다 */
export function isInstalledApp(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}
