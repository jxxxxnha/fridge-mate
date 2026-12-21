// 지금 연 브라우저에 맞는 홈 화면 추가 방법 (NOTI-6). 화면 코드에서만 쓴다.
// 버튼 이름과 위치는 2026-12-17에 확인한 설명서를 따른다. 브라우저가 바뀌면 여기만 고친다.
// - 아이폰 Safari: https://support.apple.com/ko-kr/guide/iphone/iphea86e5236/ios
// - 아이패드 Safari: https://support.apple.com/ko-kr/guide/ipad/ipad8f1f7a29/ipados
// - 아이폰 Chrome: https://support.google.com/chrome/answer/15085120?hl=ko&co=GENIE.Platform%3DiOS
// - 안드로이드 Chrome: https://support.google.com/chrome/answer/9658361?hl=ko&co=GENIE.Platform%3DAndroid
// - 삼성 인터넷: https://www.samsungsvc.co.kr/solution/36791 (안드로이드 12까지의 안내)

import { isAndroid, isIos } from "@/lib/device";

export type InstallStepIcon = "page-menu" | "more" | "share" | "add" | "browser-menu" | "samsung-menu";

/** 누를 곳을 보여 주는 그림. install-step-picture.tsx에서 그린다 */
export type InstallStepPicture =
  /** 아이폰 Safari의 아래 막대: 주소창 안 왼쪽 끝 / 주소창 오른쪽 */
  | "safari-menu"
  | "safari-more"
  /** 화면 맨 아래 단추 줄의 가운데 / 오른쪽 끝 */
  | "bottom-center"
  | "bottom-end"
  /** 화면 맨 위 주소창의 안쪽 끝 / 바깥 오른쪽 */
  | "top-inside"
  | "top-outside"
  /** 열린 목록의 첫 줄 / 마지막 줄 */
  | "list-first"
  | "list-last"
  /** 마지막 확인 화면: 단추가 오른쪽 위 / 오른쪽 아래 */
  | "confirm-top"
  | "confirm-bottom"
  /** 브라우저마다 위치가 달라서 단추만 보여 준다 */
  | "button";

/** 누를 버튼 하나. iconOnly는 글자 없이 아이콘만 있는 버튼이고, where는 찾기 어려운 버튼에만 붙인다 */
export type InstallStep = {
  picture: InstallStepPicture;
  name: string;
  icon?: InstallStepIcon;
  iconOnly?: boolean;
  where?: string;
};

export type InstallGuide =
  /** 브라우저의 버튼을 차례로 눌러 추가한다 */
  | { kind: "steps"; steps: InstallStep[] }
  /** 카카오톡 같은 앱 안에서 열었다. 추가할 수 없어서 브라우저로 연다. 모르는 앱이면 appName이 null */
  | { kind: "in-app"; appName: string | null };

const SHARE_IN_MENU: InstallStep = { picture: "list-first", icon: "share", name: "공유" };
const ADD_TO_HOME: InstallStep = { picture: "list-last", icon: "add", name: "홈 화면에 추가", where: "아래로 내려서" };
const CONFIRM: InstallStep = { picture: "confirm-top", name: "추가", where: "오른쪽 위" };

/** 주소창 옆이나 화면 아래에 아이콘만 있는 공유 버튼 */
function shareButton(picture: InstallStepPicture, where: string): InstallStep {
  return { picture, icon: "share", name: "공유", iconOnly: true, where };
}

/** 다른 앱 안의 브라우저가 자기를 알리는 글자와, 화면에 보여 줄 앱 이름 */
const IN_APP_NAMES: [RegExp, string][] = [
  [/KAKAOTALK/i, "카카오톡"],
  [/Instagram/, "인스타그램"],
  [/FBAN|FBAV|FB_IAB/, "페이스북"],
  [/NAVER\(inapp/i, "네이버 앱"],
  [/\bLine\//, "라인"],
];

/** 지금 브라우저에 맞는 방법. 휴대폰이나 태블릿이 아니면 null. 홈 화면에 추가한 앱인지(isInstalledApp)는 부르는 쪽이 먼저 확인한다 */
export function getInstallGuide(): InstallGuide | null {
  const ua = navigator.userAgent;
  const ios = isIos();
  if (!ios && !isAndroid()) return null;

  const appName = IN_APP_NAMES.find(([pattern]) => pattern.test(ua))?.[1] ?? null;
  // 이름을 모르는 앱은 이렇게 알아본다. 안드로이드는 wv 표시가 있고, 아이폰은 브라우저에 늘 있는 Safari/ 표시가 없다
  if (appName !== null || (ios ? !ua.includes("Safari/") : ua.includes("; wv)"))) {
    return { kind: "in-app", appName };
  }
  return { kind: "steps", steps: ios ? getIosSteps(ua) : getAndroidSteps(ua) };
}

function getIosSteps(ua: string): InstallStep[] {
  if (ua.includes("CriOS/")) return [shareButton("top-inside", "화면 맨 위"), ADD_TO_HOME, CONFIRM];
  // 그 밖의 브라우저(Edge, Firefox, 웨일 등). 공유 버튼의 위치가 저마다 다르다
  if (/FxiOS|EdgiOS|OPiOS|OPT\/|Whale|DuckDuckGo|Ddg\//.test(ua)) return [SHARE_IN_MENU, ADD_TO_HOME, CONFIRM];

  const safariVersion = Number(/Version\/(\d+)/.exec(ua)?.[1] ?? 0);
  if (!/iPhone|iPod/.test(ua)) {
    const share = shareButton("top-outside", "화면 맨 위");
    // 아이패드는 26부터 공유 목록이 접혀 있다
    if (safariVersion < 26) return [share, ADD_TO_HOME, CONFIRM];
    return [share, { picture: "list-last", name: "더 보기" }, { ...ADD_TO_HOME, where: undefined }, CONFIRM];
  }
  if (safariVersion < 26) return [shareButton("bottom-center", "화면 맨 아래"), ADD_TO_HOME, CONFIRM];
  // 아이폰은 26부터 공유가 메뉴 안으로 들어갔고, 26과 27의 메뉴가 다르다
  const menu: InstallStep =
    safariVersion === 26
      ? { picture: "safari-more", icon: "more", name: "더 보기", iconOnly: true, where: "화면 맨 아래" }
      : { picture: "safari-menu", icon: "page-menu", name: "페이지 메뉴", iconOnly: true, where: "화면 맨 아래" };
  return [menu, SHARE_IN_MENU, ADD_TO_HOME, CONFIRM];
}

// 설치 창을 띄울 수 있으면(install-prompt.ts) 이 순서 대신 [추가] 버튼을 보여 준다
function getAndroidSteps(ua: string): InstallStep[] {
  if (ua.includes("SamsungBrowser/")) {
    return [
      { picture: "bottom-end", icon: "samsung-menu", name: "도구", iconOnly: true, where: "화면 맨 아래" },
      { picture: "list-last", name: "현재 페이지 추가" },
      { picture: "list-last", name: "홈 화면" },
      { picture: "confirm-bottom", name: "추가" },
    ];
  }
  // Edge, 웨일, Opera도 Chrome이라고 알려서 먼저 가른다. 메뉴 이름이 저마다 달라 공통된 것만 적는다
  if (!ua.includes("Chrome/") || /EdgA|Whale|OPR\//.test(ua)) {
    return [
      { picture: "button", icon: "browser-menu", name: "브라우저 메뉴" },
      { picture: "list-last", name: "홈 화면에 추가" },
    ];
  }
  return [
    { picture: "top-outside", icon: "browser-menu", name: "더보기", iconOnly: true, where: "화면 맨 위" },
    { picture: "list-last", name: "설치 및 바로가기 만들기" },
    { picture: "list-first", name: "설치" },
  ];
}

/** 아이폰과 아이패드에서 추가해야 하는 이유 한 줄. 안드로이드는 추가하지 않아도 알림이 온다 */
export function getIosReason(): string {
  return `${/iPhone|iPod/.test(navigator.userAgent) ? "아이폰은" : "아이패드는"} 추가해야 소비기한 알림 가능`;
}

/** 홈 화면에 추가할 수 없는 앱이라는 한 줄 */
export function getInAppNotice(appName: string | null): string {
  return `${appName ?? "이 브라우저"}에서는 불가`;
}

/** 앱 안의 브라우저에서 주소창이 있는 브라우저로 여는 주소. 공식으로 정해진 방법이 아니라서 [주소 복사]를 늘 같이 둔다 */
export function getExternalBrowserUrl(href: string): string {
  if (/KAKAOTALK/i.test(navigator.userAgent)) {
    return `kakaotalk://web/openExternal?url=${encodeURIComponent(href)}`;
  }
  if (isIos()) return `x-safari-${href}`;
  // 안드로이드는 휴대폰의 기본 브라우저로 연다. 크롬으로 고정하면 크롬이 없거나 꺼 둔 휴대폰에서 아무 일도 일어나지 않는다.
  // 기본 브라우저를 정하지 않았으면 휴대폰이 열 앱을 고르게 한다
  const { host, pathname, search, protocol } = new URL(href);
  return `intent://${host}${pathname}${search}#Intent;scheme=${protocol.slice(0, -1)};end`;
}

/** 다른 브라우저에서 열 지금 화면의 주소. 로그인 뒤 돌아갈 곳(next)만 남기고 오류 표시 같은 나머지 값은 뺀다 */
export function getShareableUrl(): string {
  const url = new URL(window.location.pathname, window.location.origin);
  const next = new URLSearchParams(window.location.search).get("next");
  if (next) url.searchParams.set("next", next);
  return url.toString();
}

// 이 브라우저에서 안내를 닫았는지 적어 두는 이름
const CLOSED_KEY = "fridgeMateInstallGuideClosed";

/** 저절로 뜨는 안내를 닫은 적이 있는지 */
export function isInstallGuideClosed(): boolean {
  try {
    return localStorage.getItem(CLOSED_KEY) !== null;
  } catch {
    // 저장소가 막힌 브라우저에서는 닫은 것을 적어 둘 수 없다. 열 때마다 뜨지 않게 이미 닫은 것으로 친다
    return true;
  }
}

export function closeInstallGuide(): void {
  try {
    localStorage.setItem(CLOSED_KEY, "1");
  } catch (error) {
    console.error("홈 화면 추가 안내: 닫음 저장 실패", error);
  }
}

// 휴대폰의 설치 창에서 한 번 취소했는지 적어 두는 이름
const CANCELLED_KEY = "fridgeMateInstallDialogCancelled";

/** 안내의 [추가]로 띄운 설치 창에서 취소했을 때 부른다. 처음이면 다음에 앱을 열 때 한 번 더 묻고, 두 번째면 닫은 것으로 친다 */
export function cancelInstallDialog(): void {
  try {
    if (localStorage.getItem(CANCELLED_KEY) === null) {
      localStorage.setItem(CANCELLED_KEY, "1");
      return;
    }
  } catch {
    // 저장소가 막혀 있으면 안내가 처음부터 뜨지 않는다 (isInstallGuideClosed)
  }
  closeInstallGuide();
}
