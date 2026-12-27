// 로그인 뒤 돌아갈 주소(?next=)를 우리 앱 안의 주소로만 제한한다.
// "//다른사이트.com"이나 "https://..."를 넣어 로그인한 사용자를 바깥 사이트로 보내는 것을 막는다.
// 로그인 화면이나 콜백 주소로 돌아가면 같은 화면이 반복되니 그때도 기본 화면으로 보낸다.
// 초대 코드 입력 화면도 돌아갈 곳으로 받지 않는다. 필요하면 콜백과 proxy가 알아서 보내고,
// 마친 뒤 그 화면으로 돌아가면 같은 화면이 반복되기 때문이다.
// 온보딩은 받는다. 온보딩 도중 로그인이 풀리면 다시 로그인한 뒤 온보딩으로 돌아와야 한다.
// 이미 마친 사람이 가면 온보딩 화면이 그 주소의 ?next=로 보내므로 반복되지 않는다.

export const DEFAULT_AFTER_LOGIN = "/home"

/** 레시피 넘겨 보기. 온보딩을 건너뛴 사람에게는 이 화면이 홈을 대신한다 */
export const DISCOVER_PATH = "/discover"

/**
 * 브라우저가 주소를 읽는 방법(new URL)으로 읽어도 우리 앱 안인지.
 * 앞 글자만 보면 놓치는 주소가 있다. 브라우저는 탭과 줄바꿈을 지우고 "/./"을 정리한 뒤에 주소를 읽기 때문이다.
 * 앱 안의 주소면 어느 사이트에서 읽어도 그 사이트에 머문다. 기준이 하나면 그 이름을 직접 적은 주소가 통과하므로 두 곳에서 읽는다.
 */
function staysInApp(value: string): boolean {
  return ["http://a.invalid", "http://b.invalid"].every((base) => {
    try {
      const url = new URL(value, base)
      return url.origin === base && !url.pathname.startsWith("//")
    } catch {
      return false
    }
  })
}

export function safeNextPath(value: string | null | undefined): string {
  if (
    !value ||
    !value.startsWith("/") ||
    !staysInApp(value) ||
    value.startsWith("/login") ||
    value.startsWith("/auth/") ||
    value.startsWith("/invite")
  ) {
    return DEFAULT_AFTER_LOGIN
  }
  return value
}

/**
 * 로그인하거나 초대 코드를 넣은 뒤 갈 곳. next는 가려던 주소다 (safeNextPath를 거친 값).
 * 온보딩을 마치지 않았으면 온보딩부터 한다. 공유받은 레시피처럼 가려던 화면이 있으면 거기로 바로 간다.
 * 냉장고처럼 온보딩이 먼저 필요한 화면은 그 화면이 온보딩으로 보낸다 (onboarding-gate.tsx)
 */
export function afterLoginPath(next: string, needsOnboarding: boolean): string {
  return needsOnboarding && next === DEFAULT_AFTER_LOGIN ? onboardingPath(next) : next
}

/**
 * 온보딩을 건너뛴 뒤 갈 곳. next는 마친 뒤에 갈 주소다. 레시피 넘겨 보기로 간다.
 * 냉장고에서 온 사람은 냉장고로 간다. 넘겨 보기로 보내면 냉장고를 열 때마다 온보딩이 나와서 볼 수가 없다
 */
export function afterSkipPath(next: string): string {
  return next.startsWith("/fridge") ? next : DISCOVER_PATH
}

/** 온보딩 주소. 마친 뒤 돌아갈 주소(safeNextPath를 거친 값)를 ?next=로 붙인다. 홈이면 붙이지 않는다 */
export function onboardingPath(next: string): string {
  if (next === DEFAULT_AFTER_LOGIN) return "/onboarding"
  return `/onboarding?${new URLSearchParams({ next })}`
}
