// 앱 이름과 색 (NOTI-2). manifest.ts(안드로이드), layout.tsx(아이폰, 브라우저 탭), 로그인 화면이 같이 쓴다.
// 이름이나 색을 바꿀 때는 여기만 고친다. 이미 홈 화면에 추가한 휴대폰에는 옛 이름과 아이콘이 남을 수 있다.

/** 정식 이름. 로그인 화면, 브라우저 탭, 안드로이드 설치 창에 보인다 */
export const APP_NAME = "냉장고를 부탁해";

/** 홈 화면 아이콘 아래에 보이는 이름. 길면 잘려서 짧은 이름을 따로 둔다 */
export const APP_SHORT_NAME = "냉장고";

export const APP_DESCRIPTION =
  "식재료 등록, 소비기한 관리, 보유 재료 기반 레시피 추천";

/**
 * 앱을 열 때 잠깐 보이는 시작 화면과 맨 위 상태 표시줄의 색.
 * 여기서는 CSS 변수를 쓸 수 없어서 globals.css의 --background(흰색)와 같은 값을 직접 적는다.
 */
export const APP_COLOR = "#ffffff";
