import assert from "node:assert/strict"
import test from "node:test"

import { createLoader } from "./load-module.mjs"

// 분석 요청 하루 횟수 제한 (AI-13 #131).
// 횟수 세기 자체(한국 날짜, 동시 요청, 거절 시 횟수 안 씀)는 DB 함수 use_recognition_quota가 하고
// supabase/tests/rls_check.sql에서 확인한다. 여기서는 분석 API가 그 함수를 어떻게 쓰는지 본다.

const USER = "11111111-1111-4111-8111-111111111111"
const PATH = `${USER}/2026-12-21/33333333-3333-4333-8333-333333333333.jpg`

const { DAILY_RECOGNITION_LIMIT } = createLoader()("lib/recognition-limit")

test("하루 횟수는 양의 정수다", () => {
  assert.ok(Number.isSafeInteger(DAILY_RECOGNITION_LIMIT) && DAILY_RECOGNITION_LIMIT > 0)
})

function setup({ quota = { data: true, error: null }, signedError = null } = {}) {
  const calls = { order: [], rpc: [], events: [] }
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: USER } }, error: null }) },
    from(table) {
      if (table === "event_logs") return { insert: async (row) => { calls.events.push(row); return { error: null } } }
      if (table === "recognitions") return { insert: () => ({ select: () => ({ single: async () => ({ data: { id: 77 }, error: null }) }) }) }
      assert.equal(table, "profiles")
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { image_consent_at: "2026-12-01T00:00:00Z" }, error: null }) }) }) }
    },
    storage: {
      from: () => ({
        createSignedUrl: async () => {
          calls.order.push("signed")
          return signedError
            ? { data: null, error: signedError }
            : { data: { signedUrl: "https://example.test/signed" }, error: null }
        },
      }),
    },
    rpc: async (name, args) => {
      calls.order.push("quota")
      calls.rpc.push({ name, args })
      return quota
    },
  }
  const load = createLoader({
    "@/lib/supabase/server": { createClient: async () => client },
    "@/lib/ai-server": {
      callRecognize: async () => {
        calls.order.push("ai")
        return { ok: false, reason: "unreachable", detail: "x" }
      },
    },
  })
  return { route: load("app/api/recognitions/analyze/route"), calls }
}

const post = () => new Request("http://localhost/api/recognitions/analyze", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image_path: PATH, source_type: "receipt" }),
})

test("AI 서버를 부르기 직전에 정한 횟수로 오늘 횟수를 하나 쓴다", async (t) => {
  t.mock.method(console, "error", () => {})
  const { route, calls } = setup()
  await route.POST(post())
  assert.deepEqual(calls.rpc, [{ name: "use_recognition_quota", args: { p_limit: DAILY_RECOGNITION_LIMIT } }])
  assert.deepEqual(calls.order, ["signed", "quota", "ai"])
})

test("AI 서버가 실패해도 횟수를 쓴 뒤라 다음 요청은 또 횟수를 쓴다", async (t) => {
  t.mock.method(console, "error", () => {})
  const { route, calls } = setup()
  assert.equal((await route.POST(post())).status, 504)
  assert.equal((await route.POST(post())).status, 504)
  assert.equal(calls.rpc.length, 2)
})

test("횟수를 다 쓰면 AI 서버를 부르지 않고 429 daily_limit으로 거절한다", async () => {
  const { route, calls } = setup({ quota: { data: false, error: null } })
  const response = await route.POST(post())
  assert.equal(response.status, 429)
  assert.deepEqual(await response.json(), { ok: false, reason: "daily_limit" })
  assert.ok(!calls.order.includes("ai"))
  // 인식까지 가지 않은 거절이라 인식 실패로 남기지 않는다 (설계 문서 6-6)
  assert.equal(calls.events.length, 0)
})

test("횟수를 세지 못하면 통과시키지 않고 오류로 돌려준다", async (t) => {
  t.mock.method(console, "error", () => {})
  const { route, calls } = setup({ quota: { data: null, error: { code: "PGRST202", message: "x" } } })
  const response = await route.POST(post())
  assert.equal(response.status, 502)
  assert.ok(!calls.order.includes("ai"))
  assert.equal(calls.events.length, 0)
})

test("사진 임시 주소를 못 만들면 횟수를 쓰지 않는다", async (t) => {
  t.mock.method(console, "error", () => {})
  const { route, calls } = setup({ signedError: new Error("storage down") })
  await route.POST(post())
  assert.equal(calls.rpc.length, 0)
})
