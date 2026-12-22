import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 앱을 열고 처음 보는 홈에서만 탭 바를 숨긴다 (DESIGN-4). 홈을 떠나는 순간에 처음 보는 홈이 끝난다
const { isLeavingHome, HOME_PATH } = createLoader()("lib/first-home");

test("홈에서 다른 화면으로 가면 홈을 떠난 것이다", () => {
  assert.equal(HOME_PATH, "/home");
  for (const next of ["/fridge", "/recipes", "/my", "/add", "/recipes/12", "/login"]) {
    assert.equal(isLeavingHome("/home", next), true, next);
  }
});

test("앱을 처음 연 화면, 홈에 그대로 있는 것, 다른 화면에서 홈으로 오는 것은 떠난 것이 아니다", () => {
  assert.equal(isLeavingHome(null, "/home"), false);
  assert.equal(isLeavingHome(null, "/fridge"), false);
  assert.equal(isLeavingHome("/home", "/home"), false);
  assert.equal(isLeavingHome("/login", "/home"), false);
  assert.equal(isLeavingHome("/onboarding", "/home"), false);
  assert.equal(isLeavingHome("/fridge", "/home"), false);
  // 홈 아래 주소는 아직 없지만, 있으면 다른 화면이다
  assert.equal(isLeavingHome("/home", "/home/x"), true);
});
