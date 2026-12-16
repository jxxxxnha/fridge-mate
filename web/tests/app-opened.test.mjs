import assert from "node:assert/strict"
import test from "node:test"
import { createLoader } from "./load-module.mjs"

// 앱을 연 기록 (LOG-3)
function open(t, { online = true } = {}) {
  // 한국 시간 2026-12-17 22:00
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: new Date("2026-12-17T13:00:00Z") })
  const listeners = []
  const state = { sent: 0, online }
  globalThis.document = { visibilityState: "visible", addEventListener: (_name, listener) => listeners.push(listener) }
  const { trackAppOpened } = createLoader({
    "@/lib/send-event": { sendEvent: async () => { if (state.online) state.sent += 1; return state.online } },
  })("lib/app-opened")
  return {
    state,
    trackAppOpened,
    show(visible) {
      document.visibilityState = visible ? "visible" : "hidden"
      for (const listener of listeners) listener()
    },
    async wait(ms) {
      t.mock.timers.tick(ms)
      await new Promise((resolve) => setImmediate(resolve))
    },
  }
}

test("3초 이상 보고 있으면 한 번만 남긴다", async (t) => {
  const app = open(t)
  app.trackAppOpened()
  app.trackAppOpened()
  await app.wait(2999)
  assert.equal(app.state.sent, 0)
  await app.wait(1)
  assert.equal(app.state.sent, 1)
  app.show(false)
  app.show(true)
  await app.wait(60000)
  assert.equal(app.state.sent, 1)
})

test("3초 전에 닫으면 남기지 않는다", async (t) => {
  const app = open(t)
  app.trackAppOpened()
  await app.wait(2000)
  app.show(false)
  await app.wait(60000)
  assert.equal(app.state.sent, 0)
})

test("켜 둔 채 한국 날짜가 바뀐 뒤 돌아오면 다시 남긴다", async (t) => {
  const app = open(t)
  app.trackAppOpened()
  await app.wait(3000)
  app.show(false)
  await app.wait(3 * 60 * 60 * 1000)
  app.show(true)
  await app.wait(3000)
  assert.equal(app.state.sent, 2)
})

test("인터넷이 끊겨 보내지 못했으면 다음에 돌아왔을 때 남긴다", async (t) => {
  const app = open(t, { online: false })
  app.trackAppOpened()
  await app.wait(3000)
  assert.equal(app.state.sent, 0)
  app.state.online = true
  app.show(false)
  app.show(true)
  await app.wait(3000)
  assert.equal(app.state.sent, 1)
})
