import "server-only"

import type { SupabaseClient } from "@supabase/supabase-js"

import type { SourceType } from "@/lib/source-type"
import type { Database } from "@/lib/supabase/database.types"
import { createClient } from "@/lib/supabase/server"
import { isUuid } from "@/lib/uuid"

export { isUuid }

export type RegistrationSource = SourceType | "manual"
/**
 * 레시피 상세로 들어온 추천 목록. notification은 소비기한 알림을 눌러 연 추천 목록,
 * ingredient는 재료 상세의 [이 재료로 만들 레시피]로 연 목록, search는 레시피 검색 결과다. 검색어는 남기지 않는다.
 * discover는 레시피 넘겨 보기(/discover)다
 */
export type RecipeEntry = "recommend" | "notification" | "ingredient" | "search" | "discover"
/** 인식 실패로 세는 분석 결과. 로그인·동의·잘못된 요청처럼 인식까지 가지 않은 거절은 세지 않는다 */
export type RecognitionFailureReason = "no_food" | "error" | "unreachable"
export type EditField = "ingredient_id" | "quantity" | "unit" | "expires_at" | "storage_type" | "purchased_at"

/** 확인 화면에서 사용자가 고친 내역 */
export type RegistrationEdits = {
  added: number
  removed: number
  changed: { ai_index: number; fields: EditField[] }[]
}

export type EventProperties = {
  registration_started: { flow_id: string; source: RegistrationSource }
  registration_completed: {
    flow_id: string
    source: RegistrationSource
    recognition_wait_ms: number | null
    item_count: number
    edits: RegistrationEdits | null
  }
  app_opened: Record<string, never>
  recipe_clicked: { recipe_id: number; entry: RecipeEntry }
  recognition_failed: {
    flow_id: string | null
    source: SourceType
    reason: RecognitionFailureReason
    wait_ms: number
  }
  // cooking_completed는 complete_cooking DB 함수가 재고 변경과 함께 기록한다.
  inventory_consumed: { inventory_id: number }
  inventory_discarded: { inventory_id: number }
  inventory_restored: { inventory_id: number; previous_status: "consumed" | "discarded" }
  // notification_sent는 발송 서버(/api/notifications/send)가 관리용 연결로 직접 남긴다.
  notification_sent: { notification_id: string; item_count: number }
  notification_clicked: { notification_id: string | null }
}

export type EventName = keyof EventProperties
export type EventLog = { [Name in EventName]: { event_name: Name; properties: EventProperties[Name] } }[EventName]

/** 등록 한 번을 잇는 번호(flow_id)로 쓸 수 있는 값인지 */
export const isFlowId = isUuid

/**
 * 화면이 보낸 등록 번호. 없거나 틀리면 새로 만든다.
 * 이때는 시작 기록과 이어지지 않아 걸린 시간은 잴 수 없지만, 등록 완료와 고친 내역은 남는다.
 */
export function flowIdOrNew(value: unknown): string {
  return isFlowId(value) ? value : crypto.randomUUID()
}

const MAX_WAIT_MS = 10 * 60 * 1000

/** 화면이 잰 인식 대기 시간(ms). 없거나 말이 안 되는 값이면 null */
export function waitMsOrNull(value: unknown): number | null {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_WAIT_MS
    ? (value as number)
    : null
}

/**
 * 이미 로그인을 확인한 서버에서 기록을 남긴다. 실패해도 예외를 던지지 않는다.
 * supabase는 그 사용자의 로그인 연결이어야 한다 (event_logs는 본인 user_id로만 남길 수 있다).
 */
export async function insertEvent(
  supabase: SupabaseClient<Database>,
  userId: string,
  event: EventLog,
): Promise<"recorded" | "failed"> {
  try {
    const { error } = await supabase.from("event_logs").insert({
      user_id: userId,
      event_name: event.event_name,
      properties: event.properties,
    })
    if (error) {
      console.error("행동 기록: 저장 실패", error.code, error.message)
      return "failed"
    }
    return "recorded"
  } catch (error) {
    console.error("행동 기록: 예외", error)
    return "failed"
  }
}

export async function recordEvent(event: EventLog): Promise<"recorded" | "not_logged_in" | "failed"> {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError) {
      console.error("행동 기록: 인증 실패", authError.message)
      return "failed"
    }
    if (!user) return "not_logged_in"

    if (event.event_name === "recipe_clicked") {
      const { data: recipe, error: recipeError } = await supabase
        .from("recipes")
        .select("id")
        .eq("id", event.properties.recipe_id)
        .maybeSingle()
      if (recipeError || !recipe) return "failed"
    }

    return await insertEvent(supabase, user.id, event)
  } catch (error) {
    console.error("행동 기록: 예외", error)
    return "failed"
  }
}
