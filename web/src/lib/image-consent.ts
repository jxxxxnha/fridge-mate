import { getTodayKST } from "@/lib/expiry"

// 사진 보관 동의 (PRIV-2) 관련 주소와 날짜.

/** 동의하지 않은 사람이 [나중에]를 누르면 돌아가는 곳. 사진 대신 직접 입력을 고를 수 있는 등록 방식 화면이다 */
export const CONSENT_LATER_PATH = "/add"

/** 마이페이지의 "사진 보관 동의". 동의한 사람은 문구와 동의한 날을 다시 보고, 아직인 사람은 여기서 동의한다 */
export const MY_CONSENT_PATH = "/my/consent"

/** 동의 화면 주소. 동의한 뒤 갈 주소(가려던 사진 화면)를 ?next=로 붙인다 */
export function consentPath(next: string): string {
  return `/consent?${new URLSearchParams({ next })}`
}

/** 동의한 날을 한국 날짜로 쓴다. DB의 시각(profiles.image_consent_at)은 UTC라 밤늦게 동의하면 날짜가 다르다. "2026년 12월 24일" */
export function formatConsentDay(consentAt: string): string {
  const [year, month, day] = getTodayKST(new Date(consentAt)).split("-").map(Number)
  return `${year}년 ${month}월 ${day}일`
}
