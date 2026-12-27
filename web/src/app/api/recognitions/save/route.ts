// 인식 결과 저장 (ADD-6): POST /api/recognitions/save
// 확인 화면(ADD-5)에서 저장을 누르면 인식된 품목(recognition_items)과 냉장고 재료(inventory)를 한 번에 저장한다.
// 영수증 등록 흐름(설계 문서 4장)의 9번이다. 실제 저장은 DB 함수 save_recognition이 트랜잭션 하나로 한다.
//
// 받는 본문: { recognition_id, items, choices } (lib/recognition-save.ts의 SaveRequest)
//   + 기록용 { flow_id, recognition_wait_ms } (LOG-3). 없거나 틀려도 저장은 막지 않는다
// 돌려주는 값: lib/recognition-save.ts의 SaveResponse
//
// recognition_items에는 화면이 보낸 값이 아니라 recognitions에 저장해 둔 AI 원본을 넣는다.
// AI가 처음 준 결과와 사용자가 고친 결과(inventory)를 비교해 인식 정확도를 재기 위해서다 (설계 문서 5장).
//
// 같은 재료 묶음 (lib/batch-merge.ts): 저장하기 전에 넣을 재료마다 냉장고에 더할 수 있는 묶음이 있는지 찾는다.
// 있는데 화면이 고른 것(choices)이 없거나 지금과 맞지 않으면, 저장하지 않고 needs_choice로 그 재료들을 돌려준다.
// 화면은 "이미 있는 재료" 창으로 묻고 고른 것을 붙여 다시 보낸다

import { revalidatePath } from "next/cache"
import { after } from "next/server"
import { isAuthRetryableFetchError } from "@supabase/supabase-js"

import { findExistingMatches, resolveChoices, type ExistingMatch } from "@/lib/batch-merge"
import { flowIdOrNew, recordEvent, waitMsOrNull } from "@/lib/event-log"
import { getTodayKST } from "@/lib/expiry"
import { parseRecognitionResult } from "@/lib/recognition-result"
import {
  buildInventoryRows,
  buildRecognitionItemRows,
  parseSaveRequest,
  type InventoryRow,
  type SaveResponse,
} from "@/lib/recognition-save"
import { transformRecognition, type DictionaryIngredient } from "@/lib/recognition-transform"
import { compareEdits } from "@/lib/registration-edits"
import { recognitionDateKST } from "@/lib/review-draft"
import { isSourceType } from "@/lib/source-type"
import type { Json } from "@/lib/supabase/database.types"
import { createClient } from "@/lib/supabase/server"

type FailureReason = Extract<SaveResponse, { ok: false }>["reason"]

const FAILURE_STATUS: Record<FailureReason, number> = {
  not_logged_in: 401,
  bad_request: 400,
  not_found: 404,
  error: 500,
}

function fail(reason: FailureReason) {
  const body: SaveResponse = { ok: false, reason }
  return Response.json(body, { status: FAILURE_STATUS[reason] })
}

// save_recognition이 raise exception으로 내는 errcode (마이그레이션 20261213000000_save_recognition.sql)
const DB_ERROR_REASON: Record<string, FailureReason> = {
  "28000": "not_logged_in",
  P0002: "not_found",
  "22023": "bad_request",
  // 표의 check 조건 위반 (수량, 보관 위치 등). 위에서 검사하므로 보통은 오지 않는다
  "23514": "bad_request",
  "23503": "bad_request",
  // FM409 merge_target_changed는 아래에서 한 번 다시 정해 본다. 그래도 나면 오류다
}

export async function POST(request: Request) {
  const supabase = await createClient()

  // 로그인 확인 (분석 요청과 같은 기준). 인증 서버 일시 장애는 "오류", 로그인이 없으면 401
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()
  if (isAuthRetryableFetchError(authError)) {
    console.error("저장: 인증 서버 일시 장애", authError.status)
    return fail("error")
  }
  if (!user) return fail("not_logged_in")

  const today = getTodayKST()
  let body: unknown
  let input
  try {
    body = await request.json()
    input = parseSaveRequest(body, today)
  } catch {
    input = null
  }
  if (!input) return fail("bad_request")

  // 인식 기록과 AI 원본. RLS 때문에 남의 기록은 보이지 않아 "없음"이 된다
  const recognition = await supabase
    .from("recognitions")
    .select("source_type, ai_result, created_at")
    .eq("id", input.recognition_id)
    .maybeSingle()
  if (recognition.error) {
    console.error("저장: 인식 기록 읽기 실패", recognition.error)
    return fail("error")
  }
  if (!recognition.data) return fail("not_found")

  const { source_type: sourceType, ai_result: aiResult, created_at: createdAt } = recognition.data
  if (!isSourceType(sourceType)) {
    console.error("저장: 알 수 없는 종류")
    return fail("error")
  }
  const parsed = parseRecognitionResult(aiResult, sourceType)
  if (!parsed.ok) {
    // 분석 요청이 검사를 통과한 결과만 저장하므로 보통은 오지 않는다
    console.error("저장: 저장된 AI 원본이 양식에 맞지 않음 -", parsed.reason)
    return fail("error")
  }

  // 사전과 별명. AI가 준 이름을 사전 번호로 바꿀 때(분석 요청과 같은 방법)와 소비기한 재계산에 쓴다
  const [ingredients, aliases] = await Promise.all([
    supabase
      .from("ingredients")
      .select("id, name, storage_type, shelf_life_fridge_days, shelf_life_freezer_days, shelf_life_room_days, owner_id"),
    supabase.from("ingredient_aliases").select("ingredient_id, alias"),
  ])
  if (ingredients.error || aliases.error) {
    console.error("저장: 사전 읽기 실패", ingredients.error ?? aliases.error)
    return fail("error")
  }

  // 확인 화면이 처음 보여 준 품목과 같다. 날짜도 확인 화면처럼 인식 기록을 만든 날로 채워야
  // 다음 날 저장해도 추정 소비기한을 사용자가 고친 것으로 세지 않는다 (설계 문서 6-6).
  // 사용자가 추가한 재료는 자동으로 고르지 않는다 (#303)
  const transformed = transformRecognition(
    parsed.result,
    ingredients.data.filter((ing) => ing.owner_id === null),
    aliases.data,
    recognitionDateKST(createdAt) ?? today,
  )
  const ingredientIdByAiIndex = new Map(transformed.items.map((item) => [item.ai_index, item.ingredient_id]))
  const itemRows = buildRecognitionItemRows(parsed.result, ingredientIdByAiIndex)

  const dictionary = new Map<number, DictionaryIngredient>(ingredients.data.map((ing) => [ing.id, ing]))
  const inventory = buildInventoryRows(input.items, parsed.result, ingredientIdByAiIndex, dictionary, today)
  if (!inventory.ok) {
    console.error("저장: 받은 재료가 맞지 않음 -", inventory.reason)
    return fail("bad_request")
  }

  // 이미 저장한 기록이면 묻지 않는다 (저장은 됐는데 응답을 못 받고 다시 누른 경우). DB 함수가 already_saved를 돌려준다
  const saved = await supabase
    .from("recognition_items")
    .select("id", { count: "exact", head: true })
    .eq("recognition_id", input.recognition_id)
  if (saved.error) {
    console.error("저장: 인식 품목 읽기 실패", saved.error)
    return fail("error")
  }

  // 더할 묶음을 정한다. 물어야 하는데 고른 것이 없거나 지금 냉장고와 맞지 않으면 저장하지 않고 묻는 응답을 돌려준다
  const choices = input.choices
  const planRows = async (): Promise<InventoryRow[] | Response> => {
    if (saved.count) return inventory.rows
    const matches = await existingMatches(supabase, user.id, inventory.rows, today)
    if (!matches) return fail("error")
    const merges = resolveChoices(matches, choices)
    if (!merges) return needsChoice(matches)
    return inventory.rows.map((row, index) => {
      const target = merges.get(index)
      return target === undefined ? row : { ...row, merge_into: target.id, merge_expires_at: target.expires_at }
    })
  }
  const saveRows = (rows: InventoryRow[]) =>
    supabase.rpc("save_recognition", {
      p_recognition_id: input.recognition_id,
      p_items: itemRows as unknown as Json,
      p_inventory: rows as unknown as Json,
    })

  let rows = await planRows()
  if (rows instanceof Response) return rows
  let { data, error } = await saveRows(rows)
  if (error?.code === "FM409") {
    // 고른 묶음이 그사이 바뀌었다 (다른 기기에서 다 먹음, 자정이 지나 기한이 지남 등). 아무것도 저장되지 않았다.
    // 지금 냉장고로 한 번 더 정한다. 고른 것이 그대로 맞으면 바로 저장하고, 더할 묶음이 바뀌었으면 다시 묻는다
    rows = await planRows()
    if (rows instanceof Response) return rows
    ;({ data, error } = await saveRows(rows))
  }
  if (error) {
    const reason = DB_ERROR_REASON[error.code] ?? "error"
    console.error("저장: save_recognition 실패", error.code, error.message)
    return fail(reason)
  }

  const result = data as { status?: string; inventory_count?: number } | null
  if (result?.status === "already_saved") {
    return Response.json({ ok: true, status: "already_saved" } satisfies SaveResponse)
  }

  // 냉장고 목록과 홈이 방금 저장한 재료를 보여 주도록 미리 받아 둔 화면을 버린다 (ADD-2와 같다)
  revalidatePath("/fridge", "layout")
  revalidatePath("/home")

  // 응답을 보낸 뒤에 기록한다 (LOG-3). 이미 저장된 기록이면 위에서 끝나서 두 번 남지 않는다
  const itemCount = result?.inventory_count ?? inventory.rows.length
  const { flow_id, recognition_wait_ms } = body as Record<string, unknown>
  after(() =>
    recordEvent({
      event_name: "registration_completed",
      properties: {
        flow_id: flowIdOrNew(flow_id),
        source: sourceType,
        recognition_wait_ms: waitMsOrNull(recognition_wait_ms),
        item_count: itemCount,
        edits: compareEdits(transformed.items, input.items),
      },
    }),
  )

  return Response.json({
    ok: true,
    status: "saved",
    inventory_count: itemCount,
  } satisfies SaveResponse)
}

function needsChoice(matches: ExistingMatch[]) {
  return Response.json({ ok: true, status: "needs_choice", matches } satisfies SaveResponse)
}

/** 넣을 재료 중 냉장고에 더할 수 있는 묶음이 있는 재료. 읽지 못하면 null */
async function existingMatches(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  rows: readonly InventoryRow[],
  today: string,
): Promise<ExistingMatch[] | null> {
  // 사용자별 행은 RLS에 더해 user_id로 한 번 더 제한한다. 영수증 한 장의 재료 종류라 한 번에 읽힌다
  const { data, error } = await supabase
    .from("inventory")
    .select("id, ingredient_id, storage_type, unit, quantity, expires_at")
    .eq("user_id", userId)
    .eq("status", "active")
    .in("ingredient_id", [...new Set(rows.map((row) => row.ingredient_id))])
    .order("id")
  if (error) {
    console.error("저장: 냉장고 재료 읽기 실패", error)
    return null
  }
  return findExistingMatches(rows, data, today)
}
