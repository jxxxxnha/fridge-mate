import assert from "node:assert/strict"
import test from "node:test"
import { createLoader } from "./load-module.mjs"

// 등록 기록 (LOG-3): 화면이 들고 있는 등록 번호, 확인 화면에서 고친 내역, 저장 서버의 기록

function browser(stored = new Map()) {
  const sent = []
  globalThis.window = {
    sessionStorage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) },
  }
  const load = createLoader({
    "@/lib/send-event": { sendEvent: async (event) => { sent.push(event); return true } },
  })
  return { ...load("lib/registration-flow"), sent, stored }
}

test("등록 방식을 고르면 시작을 한 번 남기고, 그 번호가 저장까지 이어진다", () => {
  const { startFlow, ensureFlow, submitManualFlow, sent } = browser()
  startFlow("manual")
  ensureFlow("manual")
  assert.equal(sent.length, 1)
  assert.equal(submitManualFlow(), sent[0].properties.flow_id)
})

test("[저장하고 하나 더] 뒤에는 다음 재료를 고를 때 새 등록이 시작된다", () => {
  const { startFlow, ensureFlow, submitManualFlow, sent } = browser()
  startFlow("manual")
  const first = submitManualFlow()
  assert.equal(sent.length, 1)
  ensureFlow("manual")
  ensureFlow("manual")
  assert.equal(sent.length, 2)
  assert.notEqual(submitManualFlow(), first)
})

test("직접 입력 저장에 실패하면 고쳐서 다시 저장해도 같은 등록이다", () => {
  const { startFlow, ensureFlow, submitManualFlow, reopenManualFlow, sent } = browser()
  startFlow("manual")
  const first = submitManualFlow()
  reopenManualFlow()
  ensureFlow("manual")
  assert.equal(submitManualFlow(), first)
  assert.equal(sent.length, 1)
})

for (const source of ["receipt", "photo", "order_capture"]) {
  test(`새로고침해도 확인 화면이 같은 등록과 인식 시간을 안다. 다른 기록에는 붙지 않는다 (${source})`, () => {
    const first = browser()
    first.startFlow(source)
    first.linkRecognition(source, 7, 1234.6)
    const reloaded = browser(first.stored)
    assert.deepEqual(reloaded.recognitionFlow(7), {
      flow_id: first.sent[0].properties.flow_id,
      recognition_wait_ms: 1235,
    })
    assert.deepEqual(reloaded.recognitionFlow(8), { flow_id: null, recognition_wait_ms: null })
  })
}

test("인식에 실패하고 직접 입력을 고르면 새 등록이 된다", () => {
  const { startFlow, submitManualFlow, sent } = browser()
  startFlow("receipt")
  assert.equal(submitManualFlow(), null)
  startFlow("manual")
  assert.deepEqual(sent.map((event) => event.properties.source), ["receipt", "manual"])
  assert.equal(submitManualFlow(), sent[1].properties.flow_id)
})

// ---- 저장 서버 ----

const FLOW_ID = "0b6f3c1e-58a4-4f0e-9d0c-3f1f5a2b7c11"
const DICTIONARY = [
  { id: 1, name: "대파", storage_type: "fridge", shelf_life_fridge_days: 7, shelf_life_freezer_days: 60, shelf_life_room_days: null, owner_id: null },
  { id: 2, name: "달걀", storage_type: "fridge", shelf_life_fridge_days: 30, shelf_life_freezer_days: null, shelf_life_room_days: null, owner_id: null },
  // 사용자가 추가한 재료는 이름이 같아도 인식 결과에서 자동으로 고르지 않는다 (#303)
  { id: 900, name: "대파", storage_type: "room", shelf_life_fridge_days: null, shelf_life_freezer_days: null, shelf_life_room_days: null, owner_id: "user-a" },
]
const aiItem = (raw, name, extra = {}) => ({
  raw_name: raw, name, unmatched: false, is_food: true, quantity: 1, unit: "개", package_amount: null, amount_unit: null,
  price: null, expires_at: null, needs_review: false, confidence: 0.9, ...extra,
})

function saveServer({ status = "saved", inventory = [], rpc } = {}) {
  const events = []
  const calls = []
  // 2026-12-10에 인식하고 오늘(시험을 돌리는 날) 저장한다
  const recognition = {
    source_type: "photo",
    created_at: "2026-12-10T01:00:00+00:00",
    ai_result: {
      source_type: "photo", store_name: null, purchased_at: null, total_price: null,
      items: [aiItem("대파", "대파"), aiItem("계란", "달걀")],
    },
  }
  // 거르기(eq, in)와 정렬은 흉내 내지 않는다. inventory에는 이 사용자의 있음 상태 줄만 넣는다
  const result = (data) => {
    const query = Object.assign(Promise.resolve({ data, error: null, count: Array.isArray(data) ? data.length : null }), {
      eq: () => query,
      in: () => query,
      order: () => query,
      maybeSingle: async () => ({ data, error: null }),
    })
    return query
  }
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "user-a" } }, error: null }) },
    from: (table) => ({
      select: () =>
        result({ recognitions: recognition, ingredients: DICTIONARY, ingredient_aliases: [], recognition_items: [], inventory }[table]),
    }),
    rpc: async (_name, args) => {
      calls.push(args)
      return rpc?.(args, calls.length) ?? { data: { status, inventory_count: args.p_inventory.length }, error: null }
    },
  }
  const pending = []
  const real = createLoader({ "@/lib/supabase/server": {} })("lib/event-log")
  const load = createLoader({
    "next/cache": { revalidatePath: () => {} },
    "next/server": { after: (callback) => pending.push(callback) },
    "@/lib/supabase/server": { createClient: async () => client },
    "@/lib/event-log": { ...real, recordEvent: async (event) => { events.push(event); return "recorded" } },
  })
  const { POST } = load("app/api/recognitions/save/route")
  return {
    events,
    calls,
    async save(items, extra = {}) {
      const response = await POST(new Request("http://localhost/api/recognitions/save", {
        method: "POST", body: JSON.stringify({ recognition_id: 7, items, ...extra }),
      }))
      const body = await response.json()
      assert.equal(events.length, 0, "응답을 만들기 전에 기록하면 안 된다")
      for (const callback of pending) await callback()
      return body
    },
  }
}

const shown = [
  { ai_index: 0, ingredient_id: 1, quantity: 1, unit: "개", storage_type: "fridge", purchased_at: "2026-12-10", expires_at: "2026-12-17", expires_source: "estimated" },
  { ai_index: 1, ingredient_id: 2, quantity: 1, unit: "개", storage_type: "fridge", purchased_at: "2026-12-10", expires_at: "2027-01-09", expires_source: "estimated" },
]

test("고치지 않고 저장하면 다른 날 저장해도 수정이 0이다", async () => {
  const { save, events } = saveServer()
  assert.equal((await save(shown, { flow_id: FLOW_ID, recognition_wait_ms: 5200 })).status, "saved")
  assert.deepEqual(events, [{
    event_name: "registration_completed",
    properties: {
      flow_id: FLOW_ID, source: "photo", recognition_wait_ms: 5200, item_count: 2,
      edits: { added: 0, removed: 0, changed: [] },
    },
  }])
})

test("추가·삭제·변경은 칸 이름만 남긴다", async () => {
  const { save, events } = saveServer()
  await save([
    { ...shown[0], quantity: 2, storage_type: "freezer", expires_at: "2027-02-08" },
    { ...shown[1], ai_index: null },
  ], { flow_id: FLOW_ID, recognition_wait_ms: 100 })
  assert.deepEqual(events[0].properties.edits, {
    added: 1, removed: 1,
    changed: [{ ai_index: 0, fields: ["quantity", "expires_at", "storage_type"] }],
  })
})

test("사용자가 추가한 재료를 골라 저장할 수 있다", async () => {
  const { save, events } = saveServer()
  const picked = { ...shown[0], ingredient_id: 900, expires_at: null, expires_source: null }
  assert.equal((await save([picked, shown[1]], { flow_id: FLOW_ID })).status, "saved")
  assert.deepEqual(events[0].properties.edits.changed, [{ ai_index: 0, fields: ["ingredient_id", "expires_at"] }])
})

test("등록 번호가 없거나 틀려도 저장되고, 새 번호로 남는다", async () => {
  const { save, events } = saveServer()
  assert.equal((await save(shown, { flow_id: "엉뚱한 값", recognition_wait_ms: -1 })).ok, true)
  assert.match(events[0].properties.flow_id, /^[0-9a-f-]{36}$/)
  assert.equal(events[0].properties.recognition_wait_ms, null)
})

test("이미 저장된 인식 기록이면 다시 남기지 않는다", async () => {
  const { save, events } = saveServer({ status: "already_saved" })
  assert.equal((await save(shown, { flow_id: FLOW_ID })).status, "already_saved")
  assert.equal(events.length, 0)
})

// ---- 같은 재료 묶음 (lib/batch-merge.ts) ----

// 날짜가 지나 시험이 깨지지 않게 먼 날짜를 직접 넣은 달걀을 쓴다
const egg = { ...shown[1], expires_at: "2099-12-30", expires_source: "user" }
const eggBatch = () => ({ id: 31, ingredient_id: 2, storage_type: "fridge", unit: "개", quantity: 6, expires_at: "2099-12-30" })

test("냉장고에 소비기한이 같은 묶음이 있으면 저장하지 않고 묻고, 고른 묶음에 더해 기록은 한 번만 남긴다", async () => {
  const { save, calls, events } = saveServer({ inventory: [eggBatch()] })
  const asked = await save([shown[0], egg], { flow_id: FLOW_ID })
  assert.deepEqual(asked, {
    ok: true,
    status: "needs_choice",
    matches: [
      {
        index: 1,
        batch: { id: 31, quantity: 6, unit: "개", expires_at: "2099-12-30" },
        incoming: { quantity: 1, unit: "개", expires_at: "2099-12-30" },
      },
    ],
  })
  assert.equal(calls.length, 0)
  assert.equal(events.length, 0)

  const saved = await save([shown[0], egg], {
    flow_id: FLOW_ID,
    choices: [{ index: 1, merge_into: 31, batch_expires_at: "2099-12-30" }],
  })
  assert.equal(saved.status, "saved")
  assert.equal(calls.length, 1)
  assert.equal(calls[0].p_inventory[1].merge_into, 31)
  // DB 함수가 한 번 더 확인하게 창에 보여 준 소비기한도 보낸다
  assert.equal(calls[0].p_inventory[1].merge_expires_at, "2099-12-30")
  assert.equal("merge_into" in calls[0].p_inventory[0], false)
  assert.equal("merge_expires_at" in calls[0].p_inventory[0], false)
  assert.equal(events.length, 1)
  assert.equal(events[0].properties.flow_id, FLOW_ID)
})

test("[다른 소비기한으로 저장]을 고르면 더하지 않고, 고른 묶음이 지금과 다르면 다시 묻는다", async () => {
  const separate = saveServer({ inventory: [eggBatch()] })
  assert.equal((await separate.save([egg], { choices: [{ index: 0, merge_into: null }] })).status, "saved")
  assert.equal("merge_into" in separate.calls[0].p_inventory[0], false)
  const stale = saveServer({ inventory: [eggBatch()] })
  assert.equal(
    (await stale.save([egg], { choices: [{ index: 0, merge_into: 99, batch_expires_at: "2099-12-30" }] })).status,
    "needs_choice",
  )
  assert.equal(stale.calls.length, 0)
})

test("소비기한을 모르는 재료를 더하기로 골랐는데 그사이 묶음의 소비기한이 바뀌면 다시 묻는다", async () => {
  // 창에는 12/30 묶음으로 보였는데 다른 기기에서 12/31로 고쳤다
  const unknown = { ...egg, expires_at: null, expires_source: null }
  const { save, calls, events } = saveServer({ inventory: [{ ...eggBatch(), expires_at: "2099-12-31" }] })
  const asked = await save([unknown], { choices: [{ index: 0, merge_into: 31, batch_expires_at: "2099-12-30" }] })
  assert.equal(asked.status, "needs_choice")
  assert.equal(asked.matches[0].batch.expires_at, "2099-12-31")
  assert.equal(calls.length, 0)
  assert.equal(events.length, 0)
})

test("고른 묶음이 저장하는 사이 사라지면 한 번 더 정해서 새 묶음으로 저장한다", async () => {
  const inventory = [eggBatch()]
  const { save, calls, events } = saveServer({
    inventory,
    rpc: (_args, n) => {
      if (n > 1) return undefined
      inventory.length = 0
      return { data: null, error: { code: "FM409", message: "merge_target_changed" } }
    },
  })
  const saved = await save([egg], { choices: [{ index: 0, merge_into: 31, batch_expires_at: "2099-12-30" }] })
  assert.equal(saved.status, "saved")
  assert.equal(calls.length, 2)
  assert.equal("merge_into" in calls[1].p_inventory[0], false)
  assert.equal(events.length, 1)
})

test("더할 묶음이 저장하는 사이 바뀌면 저장하지 않고 바뀐 묶음으로 다시 묻는다", async () => {
  const inventory = [eggBatch()]
  const { save, calls, events } = saveServer({
    inventory,
    rpc: (_args, n) => {
      if (n > 1) return undefined
      inventory[0] = { ...inventory[0], id: 32 }
      return { data: null, error: { code: "FM409", message: "merge_target_changed" } }
    },
  })
  const asked = await save([egg], { choices: [{ index: 0, merge_into: 31, batch_expires_at: "2099-12-30" }] })
  assert.equal(asked.status, "needs_choice")
  assert.equal(asked.matches[0].batch.id, 32)
  assert.equal(calls.length, 1)
  assert.equal(events.length, 0)
})
