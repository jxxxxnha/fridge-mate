import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 홈 [냉장고 열기]로 문이 열릴 때 위 문과 아래 문이 나뉘는 높이 (DESIGN-5, lib/door-opening.ts).
// 문 그림(390 × 844)은 화면을 꽉 채우도록 가운데 기준으로 늘어나서, 화면 비율마다 나뉘는 높이가 다르다
const { doorSplitY } = createLoader()("lib/door-opening");

/** 화면에서 잰 높이를 문 그림 안의 높이로 되돌린다. 언제나 시안 v7의 344여야 한다 */
function pictureY(width, height) {
  const k = Math.max(width / 390, height / 844);
  return (doorSplitY(width, height) - (height - 844 * k) / 2) / k;
}

test("시안 크기 화면에서는 시안 v7처럼 344에서 나뉜다", () => {
  assert.equal(doorSplitY(390, 844), 344);
  assert.equal(doorSplitY(780, 1688), 688);
});

test("시안보다 넓거나 긴 화면에서도 그림의 같은 줄(344)에서 나뉜다", () => {
  // 넓은 화면(폭 480): 그림이 폭에 맞춰 늘어나 위아래가 잘린다
  assert.ok(Math.abs(doorSplitY(480, 844) - 326.0) < 0.1);
  // 짧은 화면(iPhone SE 375 × 667): 폭에 맞춰 줄고 위아래가 잘린다
  assert.ok(Math.abs(doorSplitY(375, 667) - 258.5) < 0.1);
  // 긴 화면(390 × 900): 높이에 맞춰 늘어나 양옆이 잘린다
  assert.ok(Math.abs(doorSplitY(390, 900) - 366.8) < 0.1);
  for (const [width, height] of [[480, 844], [375, 667], [390, 900], [430, 932], [360, 780]]) {
    assert.ok(Math.abs(pictureY(width, height) - 344) < 1e-9, `${width} × ${height}`);
  }
});
