// AI 결과 양식 검사 시험: lib/recognition-result.ts의 금액 범위와 예비 결과 칸 (설계 문서 6-4)
import assert from "node:assert/strict"
import test from "node:test"

import { createLoader } from "./load-module.mjs"

const { parseRecognitionResult } = createLoader()("lib/recognition-result")
const MAX_WON = 2_147_483_647

const receipt = (total_price) => ({
  source_type: "receipt", store_name: null, purchased_at: null, total_price, items: [],
})

test("금액은 DB의 int 칸에 들어가는 값까지만 받는다", () => {
  assert.equal(parseRecognitionResult(receipt(0), "receipt").ok, true)
  assert.equal(parseRecognitionResult(receipt(MAX_WON), "receipt").ok, true)
  // 바코드를 금액으로 적은 값. 그대로 두면 저장할 때 실패한다
  assert.equal(parseRecognitionResult(receipt(8801234567890), "receipt").ok, false)
  assert.equal(parseRecognitionResult(receipt(-1), "receipt").ok, false)
})

test("예비 결과 칸은 없어도 되고, 있으면 참·거짓만 받는다", () => {
  // 예비 결과를 모르는 AI 서버의 답과 예전에 저장한 기록
  const before = parseRecognitionResult(receipt(0), "receipt")
  assert.equal(before.ok && before.result.fallback, false)
  const fallback = parseRecognitionResult({ ...receipt(0), fallback: true }, "receipt")
  assert.equal(fallback.ok && fallback.result.fallback, true)
  assert.equal(parseRecognitionResult({ ...receipt(0), fallback: false }, "receipt").ok, true)
  for (const value of [null, "true", 1]) {
    assert.equal(parseRecognitionResult({ ...receipt(0), fallback: value }, "receipt").ok, false)
  }
  // 다른 칸은 여전히 빠지거나 더 있으면 안 된다
  assert.equal(parseRecognitionResult({ ...receipt(0), fall_back: true }, "receipt").ok, false)
  assert.equal(parseRecognitionResult({ source_type: "receipt", items: [], fallback: true }, "receipt").ok, false)
})

test("식재료 사진에는 예비 결과가 없다", () => {
  const photo = { ...receipt(null), source_type: "photo" }
  assert.equal(parseRecognitionResult({ ...photo, fallback: false }, "photo").ok, true)
  assert.equal(parseRecognitionResult({ ...photo, fallback: true }, "photo").ok, false)
})
