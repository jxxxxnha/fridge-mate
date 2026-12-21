// 분석 요청 하루 횟수 제한 (AI-13 #131).
// 한 사람이 사진을 계속 올리면 LLM·VLM 비용이 바로 늘고, 월 한도(#77)에 걸리면 모든 사람의 인식이 멈춘다.
// 횟수는 DB의 사용량 표(recognition_usage)에서 use_recognition_quota 함수로 센다.
// 한국 날짜 계산과 동시 요청 처리는 그 함수가 한다 (20261221140000_recognition_daily_usage.sql).

/**
 * 한 사람이 하루(한국 날짜)에 분석할 수 있는 횟수. 모든 사용자가 같다.
 * 임시 값이다. AI-6에서 장당 비용이 나오면 "월 한도 ÷ 인원 ÷ 베타 일수"로 다시 정한다 (결정 로그 L2-8)
 */
export const DAILY_RECOGNITION_LIMIT = 20
