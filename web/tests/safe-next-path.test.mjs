import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 로그인 뒤 돌아갈 주소(?next=)를 앱 안으로만 제한한다 (BETA-5)
const { safeNextPath } = createLoader()("lib/safe-next-path");

test("앱 안의 주소는 그대로 돌려준다", () => {
  for (const path of [
    "/home",
    "/fridge/12",
    "/recipes?ingredients=1&ingredients=2",
    "/recipes?from=https://example.com//a",
    "/recipes?q=%EB%8C%80%ED%8C%8C#top",
  ]) assert.equal(safeNextPath(path), path);
});

test("바깥 주소로 읽히는 값은 홈으로 바꾼다", () => {
  for (const value of [
    "https://example.com",
    "//example.com",
    "/\\example.com",
    // 브라우저는 탭과 줄바꿈을 지우고 읽는다
    "/\t/example.com",
    "/\n/example.com",
    "/\r\n/example.com",
    "/\t\\example.com",
    // 정리하면 //example.com이 된다
    "/.//example.com",
    "/%2e//example.com",
    "/a/..//example.com",
    "/\t/",
    // 검사할 때 기준으로 쓰는 이름을 적어도 통과하지 않는다
    "//a.invalid/x",
    "//b.invalid/x",
    "/\t/a.invalid",
  ]) assert.equal(safeNextPath(value), "/home", JSON.stringify(value));
});

test("값이 없거나 같은 화면이 반복되는 주소는 홈으로 바꾼다", () => {
  for (const value of [null, undefined, "", "home", "/login", "/auth/callback", "/onboarding", "/invite"]) {
    assert.equal(safeNextPath(value), "/home", String(value));
  }
});
