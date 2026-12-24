import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 마이페이지 "피드백 남기기" 주소 확인 (BETA-8)
const { parseFeedbackUrl } = createLoader()("lib/feedback-url");

test("https:// 주소는 그대로 돌려준다", () => {
  for (const url of [
    "https://example.com",
    "https://example.com/form/abc?entry=1&lang=ko#top",
    "HTTPS://example.com/form",
  ]) assert.equal(parseFeedbackUrl(url), url);
});

test("앞뒤에 붙은 빈칸과 줄바꿈은 뺀다", () => {
  assert.equal(parseFeedbackUrl("  https://example.com/form\n"), "https://example.com/form");
});

test("값이 없으면 null", () => {
  for (const value of [undefined, "", "   "]) assert.equal(parseFeedbackUrl(value), null);
});

test("https:// 주소가 아니면 null", () => {
  for (const value of [
    "http://example.com",
    "javascript:alert(1)",
    "mailto:someone@example.com",
    "example.com/form",
    "//example.com/form",
    "/feedback",
    "https:example.com",
    "https:/example.com",
    "[피드백 주소] https://example.com",
  ]) assert.equal(parseFeedbackUrl(value), null, value);
});

test("https://로 시작해도 주소로 읽을 수 없으면 null", () => {
  for (const value of ["https://", "https://exa mple.com"]) assert.equal(parseFeedbackUrl(value), null, value);
});
