// 분석 요청 (ADD-4): POST /api/recognitions/analyze
// 화면이 사진 보관함에 올린 사진을 AI 서버에 보내 인식하고, 확인 화면(ADD-5)이 쓸 결과를 돌려준다.
// 영수증 등록 흐름(설계 문서 4장)의 3~8번이다. 화면은 AI 서버를 직접 부르지 않는다 (AGENTS.md).
//
// 받는 본문: { image_path, source_type, flow_id?, mock_scenario? }
// - image_path: ADD-3이 올린 사진의 보관함 안 경로 ({user_id}/{YYYY-MM-DD}/{UUID}.jpg)
// - source_type: receipt, photo, order_capture (lib/source-type.ts)
// - flow_id: 등록 한 번을 잇는 번호 (LOG-3). 인식 실패 기록(recognition_failed)에만 쓴다. 없거나 틀리면 null로 남긴다
// - mock_scenario: 가짜 응답 시험용. 베타(Production)에서는 무시한다
//
// 돌려주는 값은 lib/recognition-transform.ts의 AnalyzeResponse다.
// 사진 보관에 동의하지 않았으면 403 consent_required로 거절한다 (PRIV-2).
// 오늘(한국 날짜) 분석 횟수를 다 썼으면 AI 서버를 부르지 않고 429 daily_limit으로 거절한다 (AI-13).
// 요청을 받아들인 뒤 인식에 실패하면 recognition_failed를 남긴다 (설계 문서 6-6).

import { isAuthRetryableFetchError, StorageApiError } from "@supabase/supabase-js"

import { callRecognize } from "@/lib/ai-server"
import { insertEvent, isFlowId, type RecognitionFailureReason } from "@/lib/event-log"
import { getTodayKST } from "@/lib/expiry"
import { isMockScenario, type MockScenario } from "@/lib/mock-scenario"
import { isOwnPhotoPath, RECOGNITION_BUCKET } from "@/lib/photo-path"
import { DAILY_RECOGNITION_LIMIT } from "@/lib/recognition-limit"
import { parseRecognitionResult } from "@/lib/recognition-result"
import {
  transformRecognition,
  type AnalyzeFailure,
  type AnalyzeFailureReason,
  type AnalyzeSuccess,
} from "@/lib/recognition-transform"
import { isSourceType, type SourceType } from "@/lib/source-type"
import type { Json } from "@/lib/supabase/database.types"
import { createClient } from "@/lib/supabase/server"

// AI 서버를 50초까지 기다리고(AI_TIMEOUT_MS), 그 앞뒤로 임시 주소 만들기와 저장이 있다. 순서는 설계 문서 6-4에 있다
export const maxDuration = 60

// 사진 임시 주소(signed URL)의 유효 시간. AI 서버가 이 안에 사진을 받아 간다
const SIGNED_URL_SECONDS = 10 * 60

const FAILURE_STATUS: Record<AnalyzeFailureReason, number> = {
  not_logged_in: 401,
  bad_request: 400,
  forbidden: 403,
  consent_required: 403,
  daily_limit: 429,
  no_food: 422,
  error: 502,
  unreachable: 504,
}

function fail(reason: AnalyzeFailureReason, recognitionId?: number) {
  const body: AnalyzeFailure =
    recognitionId === undefined ? { ok: false, reason } : { ok: false, reason, recognition_id: recognitionId }
  return Response.json(body, { status: FAILURE_STATUS[reason] })
}

function isClientStorageError(error: unknown): boolean {
  return error instanceof StorageApiError && error.status >= 400 && error.status < 500
}

type AnalyzeRequest = {
  imagePath: string
  sourceType: SourceType
  flowId: string | null
  mockScenario?: MockScenario
}

function readRequest(body: unknown): AnalyzeRequest | null {
  if (typeof body !== "object" || body === null) return null
  const { image_path, source_type, flow_id, mock_scenario } = body as Record<string, unknown>
  if (typeof image_path !== "string" || !isSourceType(source_type)) return null
  if (mock_scenario !== undefined && !isMockScenario(mock_scenario)) return null
  return {
    imagePath: image_path,
    sourceType: source_type,
    // 기록에만 쓰는 값이라 틀려도 요청을 거절하지 않는다
    flowId: isFlowId(flow_id) ? flow_id : null,
    // 베타에서는 가짜 응답 값을 넘기지 않는다. 진짜 인식 서버에서는 400으로 거절되기 때문이다
    mockScenario: process.env.VERCEL_ENV === "production" ? undefined : mock_scenario,
  }
}

export async function POST(request: Request) {
  const receivedAt = Date.now()
  const supabase = await createClient()

  // 1. 로그인 확인. getUser()는 Supabase 서버에 물어서 확인하므로 쿠키를 꾸며도 통과하지 못한다
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()
  // 인증 서버의 5xx나 네트워크 장애는 로그인 문제가 아니라 잠깐의 장애라서 "오류"로 돌려준다 (photo-upload.ts와 같은 기준)
  if (isAuthRetryableFetchError(authError)) {
    console.error("분석 요청: 인증 서버 일시 장애", authError.status)
    return fail("error")
  }
  if (!user) return fail("not_logged_in")

  // 사진 보관에 동의했는지 본다 (PRIV-2). AI 서버를 부르기 전에 막는다.
  // 동의 여부의 기준은 profiles.image_consent_at 하나다. 읽지 못하면 막지도 통과시키지도 않고 "오류"로 돌려준다
  const consent = await supabase.from("profiles").select("image_consent_at").eq("id", user.id).maybeSingle()
  if (consent.error) {
    console.error("분석 요청: 동의 여부 확인 실패", consent.error)
    return fail("error")
  }
  if (!consent.data?.image_consent_at) return fail("consent_required")

  let input: AnalyzeRequest | null
  try {
    input = readRequest(await request.json())
  } catch {
    input = null
  }
  if (!input) return fail("bad_request")

  // 받은 사진 경로의 첫 폴더가 본인 id인지 본다. 남의 사진을 분석하게 하지 않는다
  if (!isOwnPhotoPath(input.imagePath, user.id)) return fail("forbidden")

  // 여기부터의 실패는 인식 실패로 센다. 기록이 실패해도 응답은 그대로다
  const { flowId, sourceType } = input
  const userId = user.id
  async function failRecognition(reason: RecognitionFailureReason, recognitionId?: number) {
    await insertEvent(supabase, userId, {
      event_name: "recognition_failed",
      properties: { flow_id: flowId, source: sourceType, reason, wait_ms: Date.now() - receivedAt },
    })
    return fail(reason, recognitionId)
  }

  // 2. 사진 임시 주소. 로그인한 사용자 권한으로 만든다 (보관함의 "본인 폴더 읽기" 규칙)
  const signed = await supabase.storage
    .from(RECOGNITION_BUCKET)
    .createSignedUrl(input.imagePath, SIGNED_URL_SECONDS)
  if (signed.error || !signed.data) {
    // 경로와 임시 주소는 기록하지 않는다. 오류 종류와 상태만 남긴다
    const { error } = signed
    console.error(
      "분석 요청: 사진 임시 주소 만들기 실패",
      error?.name,
      error instanceof StorageApiError ? `${error.status} ${error.statusCode}` : "",
    )
    // Storage가 4xx로 답했으면 요청이 틀린 것이다 (사진이 없는 경로는 여기로 온다).
    // 5xx나 네트워크 장애(StorageUnknownError)는 잠깐의 장애라서 "오류"로 돌려준다
    return isClientStorageError(error) ? fail("bad_request") : failRecognition("error")
  }

  // 오늘(한국 날짜) 분석 횟수를 하나 쓴다 (AI-13). AI 서버를 부르기 직전에 DB에서 한 번에 센다.
  // AI 서버가 실패해도 쓴 횟수는 돌려주지 않는다. 실패한 호출에도 비용이 들 수 있기 때문이다.
  // 횟수를 다 쓴 거절과 횟수를 세지 못한 오류는 인식까지 가지 않았으니 인식 실패로 세지 않는다 (설계 문서 6-6)
  const quota = await supabase.rpc("use_recognition_quota", { p_limit: DAILY_RECOGNITION_LIMIT })
  if (quota.error) {
    console.error("분석 요청: 오늘 분석 횟수 세기 실패", quota.error.code)
    return fail("error")
  }
  if (quota.data !== true) return fail("daily_limit")

  // 3. AI 서버 부르기 (50초 제한)
  const ai = await callRecognize(input.sourceType, signed.data.signedUrl, input.mockScenario)
  if (!ai.ok) {
    console.error("분석 요청:", ai.detail)
    return failRecognition(ai.reason)
  }

  // 4. 양식 검사. 맞지 않으면 저장하지 않고 오류로 본다
  const parsed = parseRecognitionResult(ai.body, input.sourceType)
  if (!parsed.ok) {
    console.error("분석 요청: AI 결과 양식 위반 -", parsed.reason)
    return failRecognition("error")
  }
  const result = parsed.result

  // 받은 그대로 recognitions에 저장한다. 확인 화면을 거치기 전 원본이라 정확도를 재는 기준이 된다 (설계 문서 4장 7번)
  const saved = await supabase
    .from("recognitions")
    .insert({
      user_id: user.id,
      source_type: input.sourceType,
      image_path: input.imagePath,
      // 양식 검사를 통과했으니 객체다
      ai_result: ai.body as NonNullable<Json>,
      store_name: result.store_name,
      purchased_at: result.purchased_at,
      total_price: result.total_price,
    })
    .select("id")
    .single()
  if (saved.error) {
    console.error("분석 요청: 인식 기록 저장 실패", saved.error)
    return failRecognition("error")
  }
  const recognitionId = saved.data.id

  // 5. 확인 화면용으로 바꾸기. 사전은 Layer 1 기준 100개 남짓이라 한 번에 읽는다.
  // 사용자가 추가한 재료는 인식 결과에 자동으로 고르지 않아서 공식 재료만 읽는다 (#303)
  const [ingredients, aliases] = await Promise.all([
    supabase
      .from("ingredients")
      .select("id, name, storage_type, shelf_life_fridge_days, shelf_life_freezer_days, shelf_life_room_days")
      .is("owner_id", null),
    supabase.from("ingredient_aliases").select("ingredient_id, alias"),
  ])
  if (ingredients.error || aliases.error) {
    console.error("분석 요청: 사전 읽기 실패", ingredients.error ?? aliases.error)
    // 인식 결과는 저장됐고 화면은 확인 화면으로 가서 다시 읽는다. 인식 실패로 세지 않는다
    return fail("error", recognitionId)
  }

  const { items, non_food_count } = transformRecognition(
    result,
    ingredients.data,
    aliases.data,
    getTodayKST(),
  )
  // 음식 품목이 없으면 실패로 돌려준다. 인식 기록은 저장해 둔다 (인식 실패 비율을 볼 수 있게)
  if (items.length === 0) return failRecognition("no_food", recognitionId)

  // 6. 인식 기록 번호, 바꾼 결과, 예비 결과인지만 넘긴다. AI 원본은 넘기지 않는다
  const body: AnalyzeSuccess = {
    ok: true,
    recognition_id: recognitionId,
    source_type: input.sourceType,
    store_name: result.store_name,
    purchased_at: result.purchased_at,
    items,
    non_food_count,
    fallback: result.fallback,
  }
  return Response.json(body)
}
