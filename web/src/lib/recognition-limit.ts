// 분석 요청 하루 횟수 제한 (AI-13 #131).
// 한 사람이 사진을 계속 올리면 LLM·VLM 비용이 바로 늘고, 월 한도(#77)에 걸리면 모든 사람의 인식이 멈춘다.

import { getTodayKST } from "@/lib/expiry"

/**
 * 한 사람이 하루(한국 날짜)에 분석할 수 있는 횟수. 모든 사용자가 같다.
 * 임시 값이다. AI-6에서 장당 비용이 나오면 "월 한도 ÷ 인원 ÷ 베타 일수"로 다시 정한다 (결정 로그 L2-8)
 */
export const DAILY_RECOGNITION_LIMIT = 20

/** 한국 날짜로 오늘이 시작한 시각(00:00 KST)을 UTC ISO 문자열로 돌려준다. created_at과 비교할 때 쓴다 */
export function startOfTodayKST(now: Date = new Date()): string {
  return new Date(`${getTodayKST(now)}T00:00:00+09:00`).toISOString()
}

/** 오늘 이미 분석한 횟수로 한 번 더 분석할 수 있는지 */
export function canAnalyzeToday(usedToday: number, limit: number = DAILY_RECOGNITION_LIMIT): boolean {
  return usedToday < limit
}
