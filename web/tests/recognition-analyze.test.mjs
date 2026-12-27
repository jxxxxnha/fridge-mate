// 화면의 분석 요청 시험: lib/recognition-analyze.ts가 예비 결과를 알려 주는지 (#282, 설계 문서 6-4)
import assert from "node:assert/strict"
import test from "node:test"

import { createLoader } from "./load-module.mjs"

const { requestAnalyze } = createLoader()("lib/recognition-analyze")

function answer(t, body) {
  t.mock.method(globalThis, "fetch", async () => Response.json(body))
  return requestAnalyze("path.jpg", "receipt", undefined, null)
}

test("예비 결과면 fallback이 true다. [다시 시도]는 이것을 실패로 보고 목록을 바꾸지 않는다", async (t) => {
  assert.deepEqual(await answer(t, { ok: true, recognition_id: 7, fallback: true }), {
    ok: true, recognition_id: 7, fallback: true,
  })
})

test("예비 결과가 아니거나 그 칸이 없으면 false다", async (t) => {
  for (const body of [{ ok: true, recognition_id: 7, fallback: false }, { ok: true, recognition_id: 7 }]) {
    assert.deepEqual(await answer(t, body), { ok: true, recognition_id: 7, fallback: false })
  }
})
