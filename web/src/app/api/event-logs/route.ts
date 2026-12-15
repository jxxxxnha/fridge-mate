import { recordEvent, type EventLog } from "@/lib/event-log"

type ObjectValue = Record<string, unknown>
const SOURCES = ["receipt", "photo", "manual"]
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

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
      return keys(properties, ["flow_id", "source"]) && typeof properties.flow_id === "string" &&
        UUID.test(properties.flow_id) && SOURCES.includes(properties.source as string)
        ? { event_name: "registration_started", properties: { flow_id: properties.flow_id, source: properties.source as "receipt" | "photo" | "manual" } }
        : null
    case "app_opened":
    case "notification_clicked":
      return keys(properties, []) ? { event_name: value.event_name, properties: {} } : null
    case "recipe_clicked":
      return keys(properties, ["recipe_id"]) && id(properties.recipe_id)
        ? { event_name: "recipe_clicked", properties: { recipe_id: properties.recipe_id } } : null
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
