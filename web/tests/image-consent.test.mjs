import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 사진 보관 동의 (PRIV-2)의 주소와 날짜
const load = createLoader();
const { consentPath, formatConsentDay, MY_CONSENT_PATH } = load("lib/image-consent");
const { safeNextPath } = load("lib/safe-next-path");

test("동의한 날은 한국 날짜로 쓴다", () => {
  assert.equal(formatConsentDay("2026-12-24T03:00:00+00:00"), "2026년 12월 24일");
  // 한국은 UTC보다 9시간 빠르다. 한국 시간 밤 12시부터 다음 날이다
  assert.equal(formatConsentDay("2026-12-24T14:59:59.999+00:00"), "2026년 12월 24일");
  assert.equal(formatConsentDay("2026-12-24T15:00:00+00:00"), "2026년 12월 25일");
  assert.equal(formatConsentDay("2026-12-31T15:00:00+00:00"), "2027년 1월 1일");
});

test("동의한 날의 달과 날은 0을 붙이지 않는다", () => {
  assert.equal(formatConsentDay("2027-02-03T00:00:00+00:00"), "2027년 2월 3일");
});

test("동의한 뒤와 로그인한 뒤에 마이페이지의 동의 화면으로 돌아올 수 있다", () => {
  // giveImageConsent와 로그인 화면이 돌아갈 주소를 safeNextPath로 거른다. 걸러지면 홈으로 가 버린다
  assert.equal(safeNextPath(MY_CONSENT_PATH), MY_CONSENT_PATH);
  assert.equal(safeNextPath(consentPath("/add/photo?source_type=receipt")), "/consent?next=%2Fadd%2Fphoto%3Fsource_type%3Dreceipt");
});
