// 사진 화면에서 분석 요청(POST /api/recognitions/analyze, ADD-4)을 부른다 (ADD-7).
// 화면 코드에서만 부른다. AI 서버는 직접 부르지 않는다 (AGENTS.md).

import type { MockScenario } from "@/lib/mock-scenario"
import type { AnalyzeResponse } from "@/lib/recognition-transform"
import type { SourceType } from "@/lib/source-type"

/**
 * 분석 요청 서버의 응답을 그대로 돌려준다.
 * 서버에 닿지 못했거나(네트워크 끊김) 정해진 모양이 아닌 답(Vercel 시간 초과 페이지 등)이 오면
 * AI 서버 응답 없음과 같이 "unreachable"로 본다. 둘 다 잠시 뒤 다시 하면 되는 경우다.
 */
export async function requestAnalyze(
  imagePath: string,
  sourceType: SourceType,
  mockScenario?: MockScenario,
): Promise<AnalyzeResponse> {
  try {
    const response = await fetch("/api/recognitions/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image_path: imagePath, source_type: sourceType, mock_scenario: mockScenario }),
    })
    const body: unknown = await response.json()
    if (typeof body === "object" && body !== null && typeof (body as { ok?: unknown }).ok === "boolean") {
      return body as AnalyzeResponse
    }
    console.error("분석 요청: 모르는 응답 모양", response.status)
  } catch (error) {
    console.error("분석 요청: 서버에 닿지 못함", error instanceof Error ? error.name : error)
  }
  return { ok: false, reason: "unreachable" }
}
