import assert from "node:assert/strict"
import test from "node:test"

import { createRequire } from "node:module"

// 라우트는 load-module이 CommonJS로 읽는다. 같은 오류 클래스를 쓰려고 여기서도 require로 읽는다
const { StorageApiError } = createRequire(import.meta.url)("@supabase/supabase-js")

import { createLoader } from "./load-module.mjs"

const USER = "11111111-1111-4111-8111-111111111111"
const FLOW = "22222222-2222-4222-8222-222222222222"
const PATH = `${USER}/2026-12-21/33333333-3333-4333-8333-333333333333.jpg`

// 음식 품목이 없는, 양식에 맞는 영수증 결과
const EMPTY_RECEIPT = { source_type: "receipt", store_name: null, purchased_at: null, total_price: null, items: [] }

function setup({
  consent = "2026-12-01T00:00:00Z",
  ai = { ok: false, reason: "unreachable", detail: "x" },
  signed = { data: { signedUrl: "https://example.test/signed" }, error: null },
  dictionaryError = null,
  eventError = null,
} = {}) {
  const events = []
  const saved = []
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: USER } }, error: null }) },
    from(table) {
      if (table === "event_logs") return { insert: async (row) => { events.push(row); return { error: eventError } } }
      if (table === "recognitions") return { insert: (row) => { saved.push(row); return { select: () => ({ single: async () => ({ data: { id: 77 }, error: null }) }) } } }
      if (table === "ingredients") return { select: () => ({ is: async (column, value) => {
        // 사용자가 추가한 재료는 읽지 않는다 (#303)
        assert.deepEqual([column, value], ["owner_id", null])
        return { data: dictionaryError ? null : [], error: dictionaryError }
      } }) }
      if (table === "ingredient_aliases") return { select: async () => ({ data: [], error: null }) }
      assert.equal(table, "profiles")
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { image_consent_at: consent }, error: null }) }) }) }
    },
    storage: { from: () => ({ createSignedUrl: async () => signed }) },
    // 오늘 분석 횟수 쓰기 (AI-13). 이 파일에서는 늘 한도 안이다
    rpc: async () => ({ data: true, error: null }),
  }
  const load = createLoader({
    "@/lib/supabase/server": { createClient: async () => client },
    "@/lib/ai-server": { callRecognize: async () => ai },
  })
  const route = load("app/api/recognitions/analyze/route")
  return { route, events, saved }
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

test("음식 품목이 없으면 no_food로 남기고 응답에는 인식 기록 번호가 그대로 있다", async () => {
  const { route, events } = setup({ ai: { ok: true, body: EMPTY_RECEIPT } })
  const response = await route.POST(post({ image_path: PATH, source_type: "receipt", flow_id: FLOW }))
  assert.equal(response.status, 422)
  assert.deepEqual(await response.json(), { ok: false, reason: "no_food", recognition_id: 77 })
  assert.deepEqual(events.map((row) => [row.properties.reason, row.properties.flow_id]), [["no_food", FLOW]])
})

test("예비 결과는 실패로 남기지 않고, 받은 그대로 저장해 셀 수 있다", async () => {
  const milk = {
    raw_name: "서울우유 1L", name: null, unmatched: true, is_food: true, quantity: 2, unit: "개",
    package_amount: null, amount_unit: null, price: 5800, expires_at: null, needs_review: true, confidence: null,
  }
  const body = { ...EMPTY_RECEIPT, items: [milk], fallback: true }
  const { route, events, saved } = setup({ ai: { ok: true, body } })
  const response = await route.POST(post({ image_path: PATH, source_type: "receipt", flow_id: FLOW }))
  assert.equal(response.status, 200)
  assert.equal((await response.json()).fallback, true)
  assert.deepEqual(events, [])
  // 예비 결과 비율은 ai_result의 fallback으로 센다 (설계 문서 6-6)
  assert.deepEqual(saved.map((row) => row.ai_result), [body])
})

test("인식 결과를 저장한 뒤 사전을 못 읽은 경우는 확인 화면으로 가므로 남기지 않는다", async (t) => {
  t.mock.method(console, "error", () => {})
  const { route, events } = setup({ ai: { ok: true, body: EMPTY_RECEIPT }, dictionaryError: { message: "down" } })
  const response = await route.POST(post({ image_path: PATH, source_type: "receipt", flow_id: FLOW }))
  assert.equal(response.status, 502)
  assert.deepEqual(await response.json(), { ok: false, reason: "error", recognition_id: 77 })
  assert.equal(events.length, 0)
})

test("사진 경로가 틀려 보관함이 4xx로 답하면 남기지 않고, 5xx는 error로 남긴다", async (t) => {
  t.mock.method(console, "error", () => {})
  const missing = setup({ signed: { data: null, error: new StorageApiError("not found", 404, "404") } })
  assert.equal((await missing.route.POST(post({ image_path: PATH, source_type: "receipt" }))).status, 400)
  assert.equal(missing.events.length, 0)

  const down = setup({ signed: { data: null, error: new StorageApiError("down", 503, "503") } })
  assert.equal((await down.route.POST(post({ image_path: PATH, source_type: "receipt" }))).status, 502)
  assert.deepEqual(down.events.map((row) => row.properties.reason), ["error"])
})

test("기록 저장이 실패해도 분석 응답은 그대로다", async (t) => {
  t.mock.method(console, "error", () => {})
  const { route, events } = setup({ eventError: { code: "XX000", message: "temporary failure" } })
  const response = await route.POST(post({ image_path: PATH, source_type: "receipt", flow_id: FLOW }))
  assert.equal(response.status, 504)
  assert.deepEqual(await response.json(), { ok: false, reason: "unreachable" })
  assert.equal(events.length, 1)
})

test("주문내역 캡처의 인식 실패는 주문내역으로 남긴다", async (t) => {
  t.mock.method(console, "error", () => {})
  const { route, events } = setup()
  assert.equal((await route.POST(post({ image_path: PATH, source_type: "order_capture", flow_id: FLOW }))).status, 504)
  assert.equal(events[0].properties.source, "order_capture")
})
