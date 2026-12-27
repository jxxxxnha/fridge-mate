// 사진 화면에서 분석 요청(POST /api/recognitions/analyze, ADD-4)을 부른다 (ADD-7).
// 화면 코드에서만 부른다. AI 서버는 직접 부르지 않는다 (AGENTS.md).

import type { MockScenario } from "@/lib/mock-scenario"
import type {
  AnalyzeFailure,
  AnalyzeFailureReason,
  AnalyzeSuccess,
} from "@/lib/recognition-transform"
import type { SourceType } from "@/lib/source-type"

/**
 * 사진 화면이 쓰는 분석 결과. 성공이면 확인 화면으로 갈 인식 기록 번호와 예비 결과인지만 쓴다.
 * 품목은 확인 화면이 인식 기록을 다시 읽어서 만든다 (결정 로그 L1-11).
 */
export type AnalyzeOutcome = Pick<AnalyzeSuccess, "ok" | "recognition_id" | "fallback"> | AnalyzeFailure

// AnalyzeFailureReason의 값 목록. satisfies Record라서 타입에 값이 늘거나 줄면 typecheck에서 걸린다
const FAILURE_REASONS = {
  unreachable: true,
  error: true,
  no_food: true,
  not_logged_in: true,
  bad_request: true,
  forbidden: true,
  consent_required: true,
  daily_limit: true,
} satisfies Record<AnalyzeFailureReason, true>

function isFailureReason(value: unknown): value is AnalyzeFailureReason {
  return typeof value === "string" && Object.hasOwn(FAILURE_REASONS, value)
}

/** 인식 기록 번호(recognitions.id)로 쓸 수 있는 값: 양의 안전한 정수 */
function isRecognitionId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
}

/** 분석 요청 서버의 응답 본문을 검사한다. 정해진 모양이 아니면 null */
function parseAnalyzeBody(body: unknown): AnalyzeOutcome | null {
  if (typeof body !== "object" || body === null) return null
  const { ok, reason, recognition_id, fallback } = body as Record<string, unknown>

  if (ok === true) {
    return isRecognitionId(recognition_id) ? { ok: true, recognition_id, fallback: fallback === true } : null
  }
  if (ok !== false || !isFailureReason(reason)) return null
  // 실패 응답의 기록 번호는 없을 수 있다. 있는데 틀린 값이면 응답 전체를 믿지 않는다
  if (recognition_id === undefined) return { ok: false, reason }
  return isRecognitionId(recognition_id) ? { ok: false, reason, recognition_id } : null
}

/**
 * 분석 요청 서버의 응답을 검사해서 돌려준다.
 * 서버에 닿지 못했거나(네트워크 끊김), JSON이 아니거나(Vercel 시간 초과 페이지 등), 정해진 모양이 아니면
 * AI 서버 응답 없음과 같이 "unreachable"로 본다. 모두 잠시 뒤 다시 하면 되는 경우다.
 */
export async function requestAnalyze(
  imagePath: string,
  sourceType: SourceType,
  mockScenario: MockScenario | undefined,
  /** 등록 한 번을 잇는 번호. 서버가 인식 실패 기록에만 쓴다 */
  flowId: string | null,
): Promise<AnalyzeOutcome> {
  try {
    const response = await fetch("/api/recognitions/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image_path: imagePath, source_type: sourceType, flow_id: flowId, mock_scenario: mockScenario }),
    })
    const outcome = parseAnalyzeBody(await response.json())
    if (outcome) return outcome
    console.error("분석 요청: 모르는 응답 모양", response.status)
  } catch (error) {
    console.error("분석 요청: 서버에 닿지 못함", error instanceof Error ? error.name : error)
  }
  return { ok: false, reason: "unreachable" }
}
