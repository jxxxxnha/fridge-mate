import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 분석 중 화면의 단계 목록 (시안 07-1)
const load = createLoader();
const { ANALYZING, stepStates } = load("lib/analyzing-steps");

test("사진을 올리는 동안에는 모든 단계가 기다린다", () => {
  assert.deepEqual(stepStates(3, null, false), ["waiting", "waiting", "waiting"]);
});

test("지난 단계는 끝나고 다음 단계는 기다린다", () => {
  assert.deepEqual(stepStates(3, 0, false), ["now", "waiting", "waiting"]);
  assert.deepEqual(stepStates(3, 1, false), ["done", "now", "waiting"]);
  // 오래 걸려도 마지막 단계에 머문다. 결과가 오기 전에 다 끝난 것처럼 보이지 않는다
  assert.deepEqual(stepStates(3, 2, false), ["done", "done", "now"]);
});

test("결과가 오면 남은 단계를 기다리지 않고 모두 끝난다", () => {
  assert.deepEqual(stepStates(3, 0, true), ["done", "done", "done"]);
  assert.deepEqual(stepStates(3, null, true), ["done", "done", "done"]);
});

test("영수증과 식재료 사진의 단계는 바로 시작하고 차례대로 넘어간다", () => {
  for (const [sourceType, { usualTime, steps }] of Object.entries(ANALYZING)) {
    assert.equal(steps[0].startsAt, 0, sourceType);
    assert.ok(steps.every((step, index) => index === 0 || step.startsAt > steps[index - 1].startsAt), sourceType);
    // "보통 10초"라고 쓴다. 그 안에 마지막 단계까지 간다
    assert.match(usualTime, /10초/);
    assert.ok(steps.at(-1).startsAt <= 10_000, sourceType);
  }
});
