// 가짜 응답 모드(설계 문서 8-4)에서 실패 경우를 흉내 내는 값.
// 분석 요청 서버(ai-server.ts)와 사진 화면(ADD-7 실패 화면 시험)이 같이 쓴다.
// ai-server.ts는 server-only라 화면에서 불러올 수 없어서 따로 둔다.
// 베타(Production)에서는 분석 요청 서버가 이 값을 무시한다 (결정 로그 L1-9 ④).

export const MOCK_SCENARIOS = ["normal", "empty", "no_food", "error", "timeout"] as const
export type MockScenario = (typeof MOCK_SCENARIOS)[number]

export function isMockScenario(value: unknown): value is MockScenario {
  return typeof value === "string" && (MOCK_SCENARIOS as readonly string[]).includes(value)
}
