import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import ts from "typescript"
import { fileURLToPath } from "node:url"

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src")

function load(relativePath, mocks) {
  const source = fs.readFileSync(path.join(src, `${relativePath}.ts`), "utf8")
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const mod = { exports: {} }
  new Function("module", "exports", "require", js)(mod, mod.exports, (name) => {
    if (name === "server-only") return {}
    if (name in mocks) return mocks[name]
    throw new Error(`읽지 못하는 경로: ${name}`)
  })
  return mod.exports
}

function setup({ user = { id: "signed-in-user" }, authError = null, insertError = null, recipeExists = true } = {}) {
  const inserts = []
  const recipeLookups = []
  const client = {
    auth: { getUser: async () => ({ data: { user }, error: authError }) },
    from(table) {
      if (table === "recipes") return {
        select: () => ({ eq: (_column, recipeId) => ({ maybeSingle: async () => {
          recipeLookups.push(recipeId)
          return { data: recipeExists ? { id: recipeId } : null, error: null }
        } }) }),
      }
      assert.equal(table, "event_logs")
      return { insert: async (row) => { inserts.push(row); return { error: insertError } } }
    },
  }
  const eventLog = load("lib/event-log", { "@/lib/supabase/server": { createClient: async () => client } })
  const route = load("app/api/event-logs/route", { "@/lib/event-log": eventLog })
  return { eventLog, route, inserts, recipeLookups }
}

const opened = { event_name: "app_opened", properties: {} }
const post = (body) => new Request("http://localhost/api/event-logs", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
})

test("화면 요청과 서버 호출이 같은 함수로 로그인 사용자 ID를 기록한다", async () => {
  const { eventLog, route, inserts } = setup()
  assert.equal((await route.POST(post({ ...opened, user_id: "someone-else" }))).status, 400)
  assert.equal((await route.POST(post(opened))).status, 200)
  assert.equal(await eventLog.recordEvent({ event_name: "recipe_clicked", properties: { recipe_id: 7 } }), "recorded")
  assert.deepEqual(inserts.map((row) => row.user_id), ["signed-in-user", "signed-in-user"])
  assert.deepEqual(inserts.map((row) => row.event_name), ["app_opened", "recipe_clicked"])
})

test("비로그인과 허용되지 않은 행동은 기록하지 않는다", async () => {
  const { route, inserts } = setup({ user: null })
  assert.equal((await route.POST(post(opened))).status, 401)
  assert.equal((await route.POST(post({ event_name: "made_up", properties: {} }))).status, 400)
  assert.equal((await route.POST(post({ event_name: "cooking_completed", properties: {} }))).status, 400)
  assert.equal((await route.POST(post({ event_name: "registration_completed", properties: {} }))).status, 400)
  assert.equal((await route.POST(post({ event_name: "inventory_discarded", properties: { inventory_id: 1 } }))).status, 400)
  assert.equal(inserts.length, 0)
})

test("DB 기록이 실패해도 호출자에게 예외를 던지지 않는다", async (t) => {
  t.mock.method(console, "error", () => {})
  const { eventLog, route } = setup({ insertError: { code: "XX000", message: "temporary failure" } })
  assert.equal(await eventLog.recordEvent(opened), "failed")
  assert.equal((await route.POST(post(opened))).status, 200)
})

test("없는 레시피의 클릭은 기록하지 않는다", async () => {
  const { eventLog, inserts, recipeLookups } = setup({ recipeExists: false })
  assert.equal(await eventLog.recordEvent({ event_name: "recipe_clicked", properties: { recipe_id: 999 } }), "failed")
  assert.deepEqual(recipeLookups, [999])
  assert.equal(inserts.length, 0)
})
