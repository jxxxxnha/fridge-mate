import assert from "node:assert/strict"
import test from "node:test"
import { createLoader } from "./load-module.mjs"

const { toCookTicket } = createLoader()("lib/cook-ticket")

const row = {
  completed_at: "2026-12-16T10:40:05.123456+00:00",
  title: "된장 두부찌개",
  image_url: "https://example.com/a.jpg",
  servings: 2,
  month_count: 15,
  used_up: 1,
  ingredients: [
    { ingredient_id: 3, name: "두부", expires_at: "2026-12-20" },
    { ingredient_id: 7, name: "애호박", expires_at: "2026-12-19" },
    { ingredient_id: 6, name: "감자", expires_at: null },
  ],
}

test("시안과 같은 값: 날짜, 시각, 번호", () => {
  assert.deepEqual(toCookTicket(row), {
    title: "된장 두부찌개",
    imageUrl: "https://example.com/a.jpg",
    date: "12.16 수",
    time: "19:40",
    servings: 2,
    monthCount: 15,
    usedUp: 1,
    number: "20261216-0015",
    ingredients: [
      { id: 3, name: "두부", expiring: false },
      { id: 7, name: "애호박", expiring: true },
      { id: 6, name: "감자", expiring: false },
    ],
  })
})

test("한국 시간으로 날이 바뀐다. 자정은 00시", () => {
  const ticket = toCookTicket({ ...row, completed_at: "2026-12-31T15:05:00Z", month_count: 1 })
  assert.equal(ticket.date, "1.1 금")
  assert.equal(ticket.time, "00:05")
  assert.equal(ticket.number, "20270101-0001")
})

test("임박은 요리한 날 기준 0~3일이고, 당일도 임박이다", () => {
  const expiring = (expires_at) =>
    toCookTicket({ ...row, ingredients: [{ ingredient_id: 1, name: "무", expires_at }] }).ingredients[0].expiring
  assert.equal(expiring("2026-12-16"), true)
  assert.equal(expiring("2026-12-19"), true)
  assert.equal(expiring("2026-12-20"), false)
  assert.equal(expiring("2026-12-15"), false)
})

test("사진과 인분이 없으면 null, 재료를 하나도 안 뺐으면 빈 목록", () => {
  const ticket = toCookTicket({ ...row, image_url: null, servings: null, used_up: 0, ingredients: [] })
  assert.equal(ticket.imageUrl, null)
  assert.equal(ticket.servings, null)
  assert.equal(ticket.usedUp, 0)
  assert.deepEqual(ticket.ingredients, [])
})

test("기록이 없거나 꼭 필요한 값이 틀리면 null, 재료 하나가 틀리면 그 재료만 빠진다", () => {
  for (const value of [null, undefined, [], "x", { ...row, title: null }, { ...row, completed_at: "x" }, { ...row, month_count: 0 }, { ...row, used_up: -1 }]) {
    assert.equal(toCookTicket(value), null)
  }
  const ticket = toCookTicket({ ...row, ingredients: [null, { name: "무" }, row.ingredients[0]] })
  assert.deepEqual(ticket.ingredients.map((item) => item.name), ["두부"])
})

// 저장(complete_cooking)은 늘 성공하고 티켓만 answer대로 답하는 가짜 연결로 POST /api/recipes/complete를 부른다
async function completeCooking(answer) {
  const signals = []
  const { POST } = createLoader({
    "next/cache": { revalidatePath() {} },
    "@/lib/supabase/server": {
      createClient: async () => ({
        auth: { getUser: async () => ({ data: { user: { id: "user-a" } }, error: null }) },
        rpc: (name) =>
          name === "complete_cooking"
            ? Promise.resolve({ data: { status: "completed" }, error: null })
            : { abortSignal: async (signal) => (signals.push(signal), answer) },
      }),
    },
  })("app/api/recipes/complete/route")
  const body = { request_id: "11111111-1111-4111-8111-111111111111", recipe_id: 1, ingredients: [] }
  const response = await POST(new Request("http://localhost/api", { method: "POST", body: JSON.stringify(body) }))
  return { status: response.status, body: await response.json(), signals }
}

test("요리 완료 응답에 티켓을 담고, 티켓을 못 읽어도 저장은 성공으로 답한다", async (t) => {
  t.mock.method(console, "error", () => {})
  const ok = await completeCooking({ data: row, error: null })
  assert.equal(ok.body.ticket.number, "20261216-0015")
  assert.ok(ok.signals[0] instanceof AbortSignal)

  const oddDate = { ...row, ingredients: [{ ingredient_id: 1, name: "무", expires_at: "infinity" }] }
  for (const answer of [
    { data: null, error: null },
    { data: null, error: { code: "PGRST202", message: "함수 없음" } },
    { data: null, error: { code: "", message: "TimeoutError" } },
    { data: oddDate, error: null },
  ]) {
    const { status, body } = await completeCooking(answer)
    assert.deepEqual({ status, body }, { status: 200, body: { ok: true, status: "completed", ticket: null } })
  }
})
