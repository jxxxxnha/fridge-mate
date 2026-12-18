import "server-only"

import { createClient } from "@/lib/supabase/server"

export type RegistrationSource = "receipt" | "photo" | "manual"
export type EditField = "ingredient_id" | "quantity" | "unit" | "expires_at" | "storage_type" | "purchased_at"

/** 확인 화면에서 사용자가 고친 내역 */
export type RegistrationEdits = {
  added: number
  removed: number
  changed: { ai_index: number; fields: EditField[] }[]
}

type EventProperties = {
  registration_started: { flow_id: string; source: RegistrationSource }
  registration_completed: {
    flow_id: string
    source: RegistrationSource
    recognition_wait_ms: number | null
    item_count: number
    edits: RegistrationEdits | null
  }
  app_opened: Record<string, never>
  recipe_clicked: { recipe_id: number }
  // cooking_completed는 complete_cooking DB 함수가 재고 변경과 함께 기록한다.
  inventory_consumed: { inventory_id: number }
  inventory_discarded: { inventory_id: number }
  inventory_restored: { inventory_id: number; previous_status: "consumed" | "discarded" }
  notification_clicked: Record<string, never>
}

export type EventName = keyof EventProperties
export type EventLog = { [Name in EventName]: { event_name: Name; properties: EventProperties[Name] } }[EventName]

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** 등록 한 번을 잇는 번호(flow_id)로 쓸 수 있는 값인지 */
export function isFlowId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value)
}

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

    const { error } = await supabase.from("event_logs").insert({
      user_id: user.id,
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
