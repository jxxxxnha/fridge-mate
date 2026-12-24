// 마이페이지 "피드백 남기기"가 여는 주소 (BETA-8). 환경 변수 NEXT_PUBLIC_FEEDBACK_URL에서 받는다.

/** https:// 주소면 그대로, 비어 있거나 다른 값이면 null. null이면 메뉴를 보여 주지 않는다 */
export function parseFeedbackUrl(value: string | undefined): string | null {
  const url = value?.trim() ?? ""
  return /^https:\/\//i.test(url) && URL.canParse(url) ? url : null
}
