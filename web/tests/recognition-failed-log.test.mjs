import assert from "node:assert/strict"
import test from "node:test"

import { createLoader } from "./load-module.mjs"

const USER = "11111111-1111-4111-8111-111111111111"
const FLOW = "22222222-2222-4222-8222-222222222222"
const PATH = `${USER}/2026-12-21/33333333-3333-4333-8333-333333333333.jpg`

function setup({ consent = "2026-12-01T00:00:00Z", ai = { ok: false, reason: "unreachable", detail: "x" } } = {}) {
  const events = []
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: USER } }, error: null }) },
    from(table) {
      if (table === "event_logs") return { insert: async (row) => { events.push(row); return { error: null } } }
      assert.equal(table, "profiles")
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { image_consent_at: consent }, error: null }) }) }) }
    },
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: "https://example.test/signed" }, error: null }) }) },
  }
  const load = createLoader({
    "@/lib/supabase/server": { createClient: async () => client },
    "@/lib/ai-server": { callRecognize: async () => ai },
  })
  const route = load("app/api/recognitions/analyze/route")
  return { route, events }
}

const post = (body) => new Request("http://localhost/api/recognitions/analyze", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
})

test("AI 서버 응답 없음은 등록 번호와 함께 인식 실패로 남긴다", async (t) => {
  t.mock.method(console, "error", () => {})
  const { route, events } = setup()
  const response = await route.POST(post({ image_path: PATH, source_type: "receipt", flow_id: FLOW }))
  assert.equal(response.status, 504)
  assert.equal(events.length, 1)
  const [{ user_id, event_name, properties }] = events
  assert.equal(user_id, USER)
  assert.equal(event_name, "recognition_failed")
  assert.deepEqual({ ...properties, wait_ms: typeof properties.wait_ms }, {
    flow_id: FLOW, source: "receipt", reason: "unreachable", wait_ms: "number",
  })
  assert.ok(properties.wait_ms >= 0)
})

test("AI 결과 양식이 틀리면 error로 남기고, 틀린 등록 번호는 null로 남긴다", async (t) => {
  t.mock.method(console, "error", () => {})
  const { route, events } = setup({ ai: { ok: true, body: { nope: true } } })
  const response = await route.POST(post({ image_path: PATH, source_type: "photo", flow_id: "not-a-uuid" }))
  assert.equal(response.status, 502)
  assert.equal(events[0].properties.reason, "error")
  assert.equal(events[0].properties.flow_id, null)
  assert.equal(events[0].properties.source, "photo")
})

test("인식까지 가지 않은 거절은 인식 실패로 세지 않는다", async () => {
  const noConsent = setup({ consent: null })
  assert.equal((await noConsent.route.POST(post({ image_path: PATH, source_type: "receipt", flow_id: FLOW }))).status, 403)
  const other = setup()
  const otherPath = PATH.replace(USER, "44444444-4444-4444-8444-444444444444")
  assert.equal((await other.route.POST(post({ image_path: otherPath, source_type: "receipt" }))).status, 403)
  assert.equal((await other.route.POST(post({ image_path: PATH, source_type: "menu" }))).status, 400)
  assert.deepEqual([...noConsent.events, ...other.events], [])
})
