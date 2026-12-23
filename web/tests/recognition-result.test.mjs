// AI 결과 양식 검사 시험: lib/recognition-result.ts의 금액 범위 (설계 문서 6-4)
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
