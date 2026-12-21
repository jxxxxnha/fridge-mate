import assert from "node:assert/strict"
import test from "node:test"

import { createLoader } from "./load-module.mjs"

// 분석 요청 하루 횟수 제한 (AI-13 #131)

const USER = "11111111-1111-4111-8111-111111111111"
const PATH = `${USER}/2026-12-21/33333333-3333-4333-8333-333333333333.jpg`

const { DAILY_RECOGNITION_LIMIT, canAnalyzeToday, startOfTodayKST } = createLoader()("lib/recognition-limit")

test("오늘의 시작은 한국 날짜 00:00이다", () => {
  // 한국 12/21 08:59 = UTC 12/20 23:59
  assert.equal(startOfTodayKST(new Date("2026-12-20T23:59:00Z")), "2026-12-20T15:00:00.000Z")
  // 한국 12/21 00:00 바로 전과 바로 뒤
  assert.equal(startOfTodayKST(new Date("2026-12-20T14:59:59Z")), "2026-12-19T15:00:00.000Z")
  assert.equal(startOfTodayKST(new Date("2026-12-20T15:00:00Z")), "2026-12-20T15:00:00.000Z")
})

test("정한 횟수까지 되고 그다음부터 안 된다", () => {
  assert.equal(canAnalyzeToday(0), true)
  assert.equal(canAnalyzeToday(DAILY_RECOGNITION_LIMIT - 1), true)
  assert.equal(canAnalyzeToday(DAILY_RECOGNITION_LIMIT), false)
  assert.equal(canAnalyzeToday(DAILY_RECOGNITION_LIMIT + 3), false)
  assert.ok(Number.isSafeInteger(DAILY_RECOGNITION_LIMIT) && DAILY_RECOGNITION_LIMIT > 0)
})

function setup({ count = 0, countError = null } = {}) {
  const calls = { countQuery: null, ai: 0, events: [] }
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: USER } }, error: null }) },
    from(table) {
      if (table === "event_logs") return { insert: async (row) => { calls.events.push(row); return { error: null } } }
      if (table === "recognitions") return {
        select: (columns, options) => ({
          eq: (eqColumn, eqValue) => ({
            gte: async (gteColumn, gteValue) => {
              calls.countQuery = { columns, options, eqColumn, eqValue, gteColumn, gteValue }
              return { count: countError ? null : count, error: countError }
            },
          }),
        }),
        insert: () => ({ select: () => ({ single: async () => ({ data: { id: 77 }, error: null }) }) }),
      }
      assert.equal(table, "profiles")
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { image_consent_at: "2026-12-01T00:00:00Z" }, error: null }) }) }) }
    },
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: "https://example.test/signed" }, error: null }) }) },
  }
  const load = createLoader({
    "@/lib/supabase/server": { createClient: async () => client },
    "@/lib/ai-server": {
      callRecognize: async () => {
        calls.ai += 1
        return { ok: false, reason: "unreachable", detail: "x" }
      },
    },
  })
  return { route: load("app/api/recognitions/analyze/route"), calls }
}

const post = () => new Request("http://localhost/api/recognitions/analyze", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image_path: PATH, source_type: "receipt" }),
})

test("횟수를 다 쓰면 AI 서버를 부르지 않고 429 daily_limit으로 거절한다", async () => {
  const { route, calls } = setup({ count: DAILY_RECOGNITION_LIMIT })
  const response = await route.POST(post())
  assert.equal(response.status, 429)
  assert.deepEqual(await response.json(), { ok: false, reason: "daily_limit" })
  assert.equal(calls.ai, 0)
  // 인식까지 가지 않은 거절이라 인식 실패로 남기지 않는다 (설계 문서 6-6)
  assert.equal(calls.events.length, 0)
})

test("한도 안이면 AI 서버까지 간다", async (t) => {
  t.mock.method(console, "error", () => {})
  const { route, calls } = setup({ count: DAILY_RECOGNITION_LIMIT - 1 })
  const response = await route.POST(post())
  assert.equal(response.status, 504)
  assert.equal(calls.ai, 1)
})

test("본인의 오늘(한국 날짜) 인식 기록만 센다", async (t) => {
  t.mock.method(console, "error", () => {})
  const { route, calls } = setup()
  await route.POST(post())
  const q = calls.countQuery
  assert.deepEqual({ eqColumn: q.eqColumn, eqValue: q.eqValue, gteColumn: q.gteColumn }, {
    eqColumn: "user_id", eqValue: USER, gteColumn: "created_at",
  })
  assert.equal(q.gteValue, startOfTodayKST())
  // 행을 받아 오지 않고 수만 센다
  assert.deepEqual(q.options, { count: "exact", head: true })
})

test("횟수를 세지 못하면 통과시키지 않고 오류로 돌려준다", async (t) => {
  t.mock.method(console, "error", () => {})
  const { route, calls } = setup({ countError: { message: "db down" } })
  const response = await route.POST(post())
  assert.equal(response.status, 502)
  assert.equal(calls.ai, 0)
  assert.equal(calls.events.length, 0)
})
