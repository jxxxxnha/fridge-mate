// AI 결과 양식 검사 시험: lib/recognition-result.ts의 금액 범위, 주문내역 캡처, 예비 결과 칸 (설계 문서 6-4)
import assert from "node:assert/strict"
import fs from "node:fs"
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

// AI 서버의 가짜 응답을 그대로 읽는다. AI 서버와 웹의 양식이 어긋나면 여기서 걸린다
const example = (name) => JSON.parse(fs.readFileSync(new URL(`../../ai-server/app/mock/${name}.json`, import.meta.url), "utf8"))

test("AI 서버의 예시 결과는 종류마다 양식 검사를 통과한다", () => {
  for (const type of createLoader()("lib/source-type").SOURCE_TYPES) {
    const parsed = parseRecognitionResult(example(type), type)
    assert.equal(parsed.ok, true, `${type}: ${parsed.reason}`)
  }
})

test("주문내역은 쇼핑앱 이름, 주문한 날, 가격을 받고 소비기한은 받지 않는다", () => {
  const order = example("order_capture")
  const { result } = parseRecognitionResult(order, "order_capture")
  assert.equal(result.store_name, order.store_name)
  assert.equal(result.purchased_at, order.purchased_at)
  assert.equal(result.items[0].price, order.items[0].price)

  const withExpiry = { ...order, items: [{ ...order.items[0], expires_at: "2026-12-31" }] }
  assert.deepEqual(parseRecognitionResult(withExpiry, "order_capture"), {
    ok: false, reason: "주문내역 캡처인데 items[0].expires_at이 있음",
  })
})

test("요청한 종류와 다른 결과는 받지 않는다", () => {
  assert.equal(parseRecognitionResult(example("order_capture"), "receipt").ok, false)
  assert.equal(parseRecognitionResult(example("receipt"), "order_capture").ok, false)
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
