import assert from "node:assert/strict"
import test from "node:test"

import { createLoader } from "./load-module.mjs"

// 사진 줄이기 (lib/image-compress.ts) 가운데 브라우저 없이 볼 수 있는 것: 줄인 크기와 긴 캡처 막기 (#250)
const { COMPRESS_SETTINGS, fitInside, isTooLong } = createLoader()("lib/image-compress")

test("보통 화면 캡처는 막지 않는다", () => {
  // 아이폰 SE, 아이폰, 갤럭시, 접는 휴대폰(22:9), 태블릿 가로, 필요한 곳만 잘라 낸 캡처
  for (const [width, height] of [[750, 1334], [1179, 2556], [1440, 3120], [1080, 2640], [2560, 1600], [1080, 500]]) {
    assert.equal(isTooLong(width, height, "order_capture"), false, `${width}×${height}`)
  }
})

test("줄인 폭이 600px보다 좁아지는 긴 캡처는 막는다", () => {
  assert.equal(isTooLong(1080, 4320, "order_capture"), false)
  assert.equal(isTooLong(1080, 4321, "order_capture"), true)
  assert.equal(isTooLong(1080, 10000, "order_capture"), true)
  // 이미 작게 줄여 저장한 긴 캡처도 비율로 막는다
  assert.equal(isTooLong(300, 1500, "order_capture"), true)

  const { maxSide, minWidth } = COMPRESS_SETTINGS.order_capture
  assert.equal(fitInside(1080, 4320, maxSide).width, minWidth)
})

test("영수증과 식재료 사진은 길어도 막지 않고, 줄이는 크기도 그대로다", () => {
  for (const type of ["receipt", "photo"]) assert.equal(isTooLong(1000, 20000, type), false, type)
  assert.deepEqual(COMPRESS_SETTINGS.receipt, { maxSide: 2400, quality: 0.85 })
  assert.deepEqual(COMPRESS_SETTINGS.photo, { maxSide: 1600, quality: 0.8 })
})
