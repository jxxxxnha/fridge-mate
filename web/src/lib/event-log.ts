import "server-only"

import { createClient } from "@/lib/supabase/server"

type Source = "receipt" | "photo" | "manual"
type EditField = "ingredient_id" | "quantity" | "unit" | "expires_at" | "storage_type" | "purchased_at"

type EventProperties = {
  registration_started: { flow_id: string; source: Source }
  registration_completed: {
    flow_id: string
    source: Source
    recognition_wait_ms: number | null
    item_count: number
    edits: { added: number; removed: number; changed: { ai_index: number; fields: EditField[] }[] } | null
  }
  app_opened: Record<string, never>
  recipe_clicked: { recipe_id: number }
  // cooking_completed는 complete_cooking DB 함수가 재고 변경과 함께 기록한다.
  inventory_consumed: { inventory_id: number }
  inventory_discarded: { inventory_id: number }
  notification_clicked: Record<string, never>
}

export type EventName = keyof EventProperties
export type EventLog = { [Name in EventName]: { event_name: Name; properties: EventProperties[Name] } }[EventName]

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
