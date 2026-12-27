import { isFlowId, isUuid, recordEvent, type EventLog, type RecipeEntry, type RegistrationSource } from "@/lib/event-log"
import { SOURCE_TYPES } from "@/lib/source-type"

type ObjectValue = Record<string, unknown>
const SOURCES: RegistrationSource[] = [...SOURCE_TYPES, "manual"]
const RECIPE_ENTRIES: RecipeEntry[] = ["recommend", "notification", "ingredient", "search", "discover"]

function object(value: unknown): value is ObjectValue {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function keys(value: ObjectValue, expected: string[]): boolean {
  return Object.keys(value).length === expected.length && expected.every((key) => key in value)
}

function id(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
}

function parseEvent(value: unknown): EventLog | null {
  if (!object(value) || !keys(value, ["event_name", "properties"]) || !object(value.properties)) return null
  const properties = value.properties
  switch (value.event_name) {
    case "registration_started":
      return keys(properties, ["flow_id", "source"]) && isFlowId(properties.flow_id) &&
        SOURCES.includes(properties.source as RegistrationSource)
        ? { event_name: "registration_started", properties: { flow_id: properties.flow_id, source: properties.source as RegistrationSource } }
        : null
    case "app_opened":
      return keys(properties, []) ? { event_name: "app_opened", properties: {} } : null
    case "notification_clicked":
      // 알림 번호가 없는 주소(번호를 붙이기 전에 보낸 알림)로 들어오면 null이다.
      // 배포 전에 열어 둔 화면은 {}를 보낸다
      if (keys(properties, [])) return { event_name: "notification_clicked", properties: { notification_id: null } }
      return keys(properties, ["notification_id"]) &&
        (properties.notification_id === null || isUuid(properties.notification_id))
        ? { event_name: "notification_clicked", properties: { notification_id: properties.notification_id } }
        : null
    case "recipe_clicked": {
      if (!id(properties.recipe_id)) return null
      // 배포 전에 열어 둔 화면은 entry 없이 보낸다. 그때는 알림 진입을 몰라서 일반 추천 목록으로 센다
      if (keys(properties, ["recipe_id"])) {
        return { event_name: "recipe_clicked", properties: { recipe_id: properties.recipe_id, entry: "recommend" } }
      }
      return keys(properties, ["recipe_id", "entry"]) && RECIPE_ENTRIES.includes(properties.entry as RecipeEntry)
        ? { event_name: "recipe_clicked", properties: { recipe_id: properties.recipe_id, entry: properties.entry as RecipeEntry } }
        : null
    }
    default:
      // 저장 성공을 확인해야 하는 행동은 해당 서버에서 recordEvent를 호출한다.
      return null
  }
}

export async function POST(request: Request) {
  let event: EventLog | null
  try {
    event = parseEvent(await request.json())
  } catch {
    event = null
  }
  if (!event) return Response.json({ ok: false, reason: "bad_request" }, { status: 400 })

  const result = await recordEvent(event)
  if (result === "not_logged_in") return Response.json({ ok: false, reason: "not_logged_in" }, { status: 401 })
  // 기록 실패는 화면의 원래 동작을 막지 않는다.
  return Response.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } })
}
