// 로그인 뒤 돌아갈 주소(?next=)를 우리 앱 안의 주소로만 제한한다.
// "//다른사이트.com"이나 "https://..."를 넣어 로그인한 사용자를 바깥 사이트로 보내는 것을 막는다.
// 로그인 화면이나 콜백 주소로 돌아가면 같은 화면이 반복되니 그때도 기본 화면으로 보낸다.

export const DEFAULT_AFTER_LOGIN = "/fridge"

export function safeNextPath(value: string | null | undefined): string {
  if (
    !value ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.startsWith("/\\") ||
    value.startsWith("/login") ||
    value.startsWith("/auth/")
  ) {
    return DEFAULT_AFTER_LOGIN
  }
  return value
}
