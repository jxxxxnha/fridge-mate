// 로그인 뒤 돌아갈 주소(?next=)를 우리 앱 안의 주소로만 제한한다.
// "//다른사이트.com"이나 "https://..."를 넣어 로그인한 사용자를 바깥 사이트로 보내는 것을 막는다.
// 로그인 화면이나 콜백 주소로 돌아가면 같은 화면이 반복되니 그때도 기본 화면으로 보낸다.
// 온보딩과 초대 코드 입력 화면도 돌아갈 곳으로 받지 않는다. 필요하면 콜백과 proxy가 알아서 보내고,
// 마친 뒤 그 화면으로 돌아가면 같은 화면이 반복되기 때문이다.

export const DEFAULT_AFTER_LOGIN = "/home"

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
    value.startsWith("/onboarding") ||
    value.startsWith("/invite")
  ) {
    return DEFAULT_AFTER_LOGIN
  }
  return value
}

/** 온보딩 주소. 마친 뒤 돌아갈 주소(safeNextPath를 거친 값)를 ?next=로 붙인다. 홈이면 붙이지 않는다 */
export function onboardingPath(next: string): string {
  if (next === DEFAULT_AFTER_LOGIN) return "/onboarding"
  return `/onboarding?${new URLSearchParams({ next })}`
}
