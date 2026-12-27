// 홈 냉장고 문(fridge-door.tsx)의 시안 좌표 계산. 서버 부품과 브라우저 부품(paper-frame.tsx)이 같이 쓴다.

/**
 * 시안(390 × 844) 좌표 n을 지금 화면에 맞춘 길이로 바꾼다. FridgeDoor 안에서만 쓴다.
 *   <div style={{ left: u(22), top: u(384) }} />
 */
export function u(n: number): string {
  return `calc(var(--u) * ${n})`;
}

/** 시안 가운데의 세로 좌표 (844 / 2). 소품 묶음을 화면 가운데에 두므로 아래끝은 여기서부터 잰다 */
export const DOOR_CENTER_Y = 422;

/**
 * 메모 아래끝이 시안 가운데에서 내려온 거리.
 * 메모(시안 v7 위 404, 178 × 196)를 -2° 기울인 아래 모서리까지다. 이름이 길어 메모나 폴라로이드가 이보다 내려오면 paper-frame.tsx가 바꿔 알린다
 */
export const MEMO_LOW = 181;

/** 날짜 자석의 위 좌표 (시안 v7). date-magnets.tsx가 쓴다 */
export const DATE_TOP = 63;

/**
 * 날짜 자석 위끝이 시안 가운데에서 올라간 거리. 짧은 화면에서 날짜가 화면 위로 잘리지 않게 fridge-door.tsx가 쓴다.
 * 숫자 자석은 기울이고 위로 올려 놓아서(date-magnets.tsx) 날짜 칸 위끝보다 6쯤 더 올라온다
 */
export const DATE_RISE = DOOR_CENTER_Y - DATE_TOP + 6;

/** 아래끝 값을 문에 알리는 CSS 변수. fridge-door.tsx의 --u 계산이 읽는다 */
export const DOOR_LOW_VAR = "--door-low";

/**
 * [냉장고 열기]를 기본 자리(화면 바닥 위 24px)보다 올리는 길이. 화면이 넉넉하면 100px 올린다.
 * 짧은 화면(높이 700px 이하)에서는 올리지 않고, 700~800px에서는 조금만 올린다. 버튼 때문에 문 소품이 작아지지 않게 하려는 것이다
 */
export const BUTTON_LIFT = "clamp(0px, 100dvh - 700px, 100px)";
