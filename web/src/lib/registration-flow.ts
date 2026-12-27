// 등록 한 번을 시작부터 저장까지 잇는 번호(flow_id)를 들고 있는다 (LOG-3, 설계 문서 6-6).
// 등록 방식을 고를 때 만들고, 저장할 때 서버에 넘긴다. 두 기록의 시각 차이가 "등록에 걸린 시간"이다.
//
// 이 탭의 sessionStorage에도 적어 둔다. 중간에 새로고침하거나 로그인하고 돌아와도 같은 등록으로 이어진다.
// 화면 코드에서만 부른다.

import type { RegistrationSource } from "@/lib/event-log"
import { sendEvent } from "@/lib/send-event"
import { isSourceType } from "@/lib/source-type"

type Flow = {
  flowId: string
  source: RegistrationSource
  /** 인식이 끝나 확인 화면으로 넘어간 인식 기록 번호. 직접 입력이나 인식 전이면 null */
  recognitionId: number | null
  /** 확인 화면으로 이어진 인식 요청이 걸린 시간(ms) */
  recognitionWaitMs: number | null
  /** 직접 입력의 저장을 눌렀다. 저장에 실패하면 false로 돌린다 */
  submitted: boolean
}

const STORAGE_KEY = "fridge-mate:registration-flow"

// 저장소를 못 쓰는 브라우저(사생활 보호 모드 등)는 메모리에만 둔다
let flow: Flow | null = null
let loaded = false

function isFlow(value: unknown): value is Flow {
  if (typeof value !== "object" || value === null) return false
  const v = value as Record<string, unknown>
  return (
    typeof v.flowId === "string" &&
    (isSourceType(v.source) || v.source === "manual") &&
    (v.recognitionId === null || typeof v.recognitionId === "number") &&
    (v.recognitionWaitMs === null || typeof v.recognitionWaitMs === "number") &&
    typeof v.submitted === "boolean"
  )
}

function read(): Flow | null {
  if (!loaded) {
    loaded = true
    try {
      const value: unknown = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? "null")
      if (isFlow(value)) flow = value
    } catch {
      // 위와 같다
    }
  }
  return flow
}

function write(next: Flow) {
  loaded = true
  flow = next
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // 위와 같다
  }
}

/** 등록 방식을 골랐을 때. 새 번호를 만들고 registration_started를 남긴다 */
export function startFlow(source: RegistrationSource) {
  // https가 아닌 주소(개발 중 휴대폰으로 접속 등)에는 randomUUID가 없다. 기록만 빠지고 등록은 그대로 된다
  if (typeof crypto.randomUUID !== "function") return
  const flowId = crypto.randomUUID()
  write({ flowId, source, recognitionId: null, recognitionWaitMs: null, submitted: false })
  void sendEvent({ event_name: "registration_started", properties: { flow_id: flowId, source } })
}

/**
 * 진행 중인 등록이 없을 때만 새로 시작한다.
 * - 직접 입력에서 [저장하고 하나 더]로 저장한 뒤 다음 재료를 고를 때 (재료마다 한 번으로 센다)
 * - 등록 방식 화면을 거치지 않고 주소로 바로 들어왔을 때
 */
export function ensureFlow(source: RegistrationSource) {
  const current = read()
  if (current && current.source === source && !current.submitted && current.recognitionId === null) return
  startFlow(source)
}

/** 직접 입력의 저장을 누를 때. 서버에 넘길 번호를 준다. 없으면 null (서버가 새로 만든다) */
export function submitManualFlow(): string | null {
  const current = read()
  if (current?.source !== "manual") return null
  write({ ...current, submitted: true })
  return current.flowId
}

/** 직접 입력 저장에 실패했을 때. 고쳐서 다시 저장하면 같은 등록으로 이어진다 */
export function reopenManualFlow() {
  const current = read()
  if (current?.source === "manual" && current.submitted) write({ ...current, submitted: false })
}

/** 분석 요청에 붙일 번호. 이 방식의 등록이 인식 전이 아니면 null (서버는 번호 없이 실패를 기록한다) */
export function analyzeFlowId(source: RegistrationSource): string | null {
  const current = read()
  return current?.source === source && current.recognitionId === null ? current.flowId : null
}

/** 인식이 끝나 확인 화면으로 갈 때. 어느 인식 기록으로 이어졌는지와 기다린 시간을 적는다 */
export function linkRecognition(source: RegistrationSource, recognitionId: number, waitMs: number) {
  const current = read()
  if (current?.source !== source) return
  write({ ...current, recognitionId, recognitionWaitMs: Math.round(waitMs) })
}

/** 확인 화면에서 저장할 때 서버에 넘길 값. 다른 탭에서 연 기록처럼 이어진 등록을 모르면 null이다 */
export function recognitionFlow(recognitionId: number): {
  flow_id: string | null
  recognition_wait_ms: number | null
} {
  const current = read()
  return current?.recognitionId === recognitionId
    ? { flow_id: current.flowId, recognition_wait_ms: current.recognitionWaitMs }
    : { flow_id: null, recognition_wait_ms: null }
}
