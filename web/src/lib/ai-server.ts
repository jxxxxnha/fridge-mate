// AI 서버 부르기 (ADD-4). 비밀 값(AI_SERVER_SECRET)을 쓰는 곳은 이 파일 하나뿐이다.
// 아래 "server-only" 때문에 화면 코드에서 불러오면 빌드가 실패한다. 비밀 값이 브라우저로 새어 나가지 않게 막는 장치다.
//
// 부르는 방법과 응답 상태는 설계 문서 6-4와 #44의 AI팀 댓글을 따른다.
// - POST {AI_SERVER_URL}/recognize/{receipt|photo}, 헤더 X-AI-Server-Secret
// - 5xx는 본문과 상관없이 "오류"다. 본문이 JSON이 아닐 수 있다

import "server-only"

import type { SourceType } from "@/lib/source-type"

/** AI 서버를 기다리는 최대 시간. 넘으면 끊고 "응답 없음"으로 본다 */
export const AI_TIMEOUT_MS = 30_000

/** 가짜 응답 모드(설계 문서 8-4)에서 실패 경우를 흉내 내는 값 */
export const MOCK_SCENARIOS = ["normal", "empty", "no_food", "error", "timeout"] as const
export type MockScenario = (typeof MOCK_SCENARIOS)[number]

export function isMockScenario(value: unknown): value is MockScenario {
  return typeof value === "string" && (MOCK_SCENARIOS as readonly string[]).includes(value)
}

export type AiCallResult =
  | { ok: true; body: unknown }
  /** detail은 서버 기록용이다. 사진 임시 주소(접근 토큰)는 넣지 않는다 */
  | { ok: false; reason: "unreachable" | "error"; detail: string }

export async function callRecognize(
  sourceType: SourceType,
  imageUrl: string,
  mockScenario?: MockScenario,
): Promise<AiCallResult> {
  const baseUrl = process.env.AI_SERVER_URL
  const secret = process.env.AI_SERVER_SECRET
  if (!baseUrl || !secret) {
    return { ok: false, reason: "error", detail: "AI_SERVER_URL 또는 AI_SERVER_SECRET이 없음" }
  }

  // 시간 제한은 응답 본문을 다 읽을 때까지 걸린다
  const signal = AbortSignal.timeout(AI_TIMEOUT_MS)
  try {
    const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/recognize/${sourceType}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-AI-Server-Secret": secret },
      body: JSON.stringify(
        mockScenario ? { image_url: imageUrl, mock_scenario: mockScenario } : { image_url: imageUrl },
      ),
      signal,
      cache: "no-store",
      // AI 서버 주소가 다른 곳으로 넘기면 비밀 값 헤더가 따라가지 않게 멈춘다
      redirect: "error",
    })

    if (!response.ok) {
      // 본문은 기록하지 않는다. 5xx는 모양이 정해져 있지 않다
      return { ok: false, reason: "error", detail: `AI 서버 HTTP ${response.status}` }
    }

    try {
      return { ok: true, body: await response.json() }
    } catch (error) {
      if (signal.aborted) throw error
      return { ok: false, reason: "error", detail: "AI 서버 응답이 JSON이 아님" }
    }
  } catch (error) {
    // 시간 초과, 연결 실패, DNS 실패 등. fetch 오류 메시지에는 주소가 들어 있지 않다
    const name = error instanceof Error ? error.name : "알 수 없는 오류"
    return { ok: false, reason: "unreachable", detail: `AI 서버 응답 없음 (${name})` }
  }
}
