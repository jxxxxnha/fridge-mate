// 사진 보관 동의 (PRIV-2) 관련 주소.

/** 동의하지 않은 사람이 [나중에]를 누르면 돌아가는 곳. 사진 대신 직접 입력을 고를 수 있는 등록 방식 화면이다 */
export const CONSENT_LATER_PATH = "/add"

/** 동의 화면 주소. 동의한 뒤 갈 주소(가려던 사진 화면)를 ?next=로 붙인다 */
export function consentPath(next: string): string {
  return `/consent?${new URLSearchParams({ next })}`
}
