import { useSyncExternalStore } from "react";

// 앱을 열고 처음 보는 홈인지 (DESIGN-4). 처음 보는 홈은 탭 바와 + 버튼 없이 닫힌 냉장고 문만 보인다.
// 브라우저 안(이 파일의 변수)에만 기억한다. 앱을 새로 열거나 새로고침하면 다시 처음이고,
// 다른 앱에 갔다가 돌아온 것은 그대로다. 로그인·온보딩처럼 홈에 들어오기 전 화면은 세지 않는다.
//
// 처음이 끝나는 때. 그 뒤로는 홈에도 탭 바와 +가 보인다
// - 홈에서 다른 화면으로 갔을 때 (first-home-tracker.tsx)
// - 홈보다 먼저 탭 바가 있는 다른 화면을 봤을 때. 알림을 눌러 냉장고 목록부터 연 경우다 (tab-bar.tsx)
//
// 값을 바꾸는 것은 브라우저에서 도는 효과(useEffect)뿐이다. 서버에서는 바뀌지 않아 다른 사람 요청과 섞이지 않는다.

export const HOME_PATH = "/home";

let ended = false;
const listeners = new Set<() => void>();

/** 처음 보는 홈을 끝낸다. 여러 번 불러도 된다 */
export function endFirstHome() {
  if (ended) return;
  ended = true;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 아직 처음 보는 홈이면 true. 홈 주소인지는 따로 본다.
 * 서버가 그리는 화면은 앱을 새로 열 때만 쓰이므로 서버에서는 늘 true다.
 */
export function useFirstHome(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => !ended,
    () => true,
  );
}

/** 주소가 previous에서 next로 바뀐 것이 홈을 떠난 것인지 */
export function isLeavingHome(previous: string | null, next: string): boolean {
  return previous === HOME_PATH && next !== HOME_PATH;
}
