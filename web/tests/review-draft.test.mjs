import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 인식 결과 확인 화면(ADD-5)의 묶음과 문구
const load = createLoader();
const { formatReviewDate, hasBlockingIssue, reviewReason } = load("lib/review-draft");

const TODAY = "2026-12-26";
const draft = (change = {}) => ({
  key: "ai-0",
  ai_index: 0,
  raw_name: "두부",
  ingredient_id: 1,
  name: "두부",
  needs_review: false,
  quantity: 2,
  unit: "모",
  storage_type: "fridge",
  purchased_at: "2026-12-25",
  expires_at: "2027-01-03",
  expires_source: "estimated",
  package_amount: null,
  amount_unit: null,
  ai_ingredient_id: 1,
  ...change,
});
const reason = (change) => reviewReason(draft(change), TODAY);

test("고칠 것이 없으면 까닭도 없다", () => {
  assert.equal(reason(), null);
  // 소비기한은 비어 있어도 저장할 수 있다
  assert.equal(reason({ expires_at: null, expires_source: null }), null);
});

test("무엇을 봐야 하는지와 지금 값을 쓴다", () => {
  assert.equal(reason({ ingredient_id: null, name: null, storage_type: null }), "사전에 없는 재료");
  assert.equal(reason({ quantity: null }), "수량 확인 필요");
  assert.equal(reason({ unit: null }), "단위 확인 필요 · 2");
  assert.equal(reason({ unit: "꾸러미" }), "단위 확인 필요 · 2꾸러미");
  assert.equal(reason({ storage_type: null }), "보관 위치 확인 필요");
  // 영수증 날짜를 오늘보다 늦게 읽음
  assert.equal(reason({ purchased_at: "2026-12-27" }), "산 날 확인 필요 · 12월 27일");
  assert.equal(reason({ expires_at: "1999-12-31" }), "소비기한 확인 필요 · 1999년 12월 31일");
  assert.equal(reason({ needs_review: true, quantity: 470, unit: "g" }), "확인 필요 · 470g");
});

test("0이라 저장할 수 없는 수량을 알려 준다", () => {
  assert.equal(reason({ quantity: 0, unit: "g" }), "수량 확인 필요 · 0g");
});

test("여러 가지가 틀리면 먼저 고칠 것 하나만 쓴다", () => {
  assert.equal(reason({ ingredient_id: null, name: null, quantity: null, unit: null, needs_review: true }), "사전에 없는 재료");
  assert.equal(reason({ quantity: null, unit: null, needs_review: true }), "수량 확인 필요");
});

test("저장이 막히는 품목은 모두 확인 필요 묶음에 있다", () => {
  // 하나라도 "바로 넣을 재료"에 있으면 [냉장고에 넣기]를 눌렀을 때 까닭 없이 막힌 것처럼 보인다
  const broken = [
    { ingredient_id: null, name: null },
    { quantity: null },
    { quantity: 0 },
    { unit: null },
    { unit: "꾸러미" },
    { storage_type: null },
    { purchased_at: "2026-12-27" },
    { purchased_at: "1999-01-01" },
    { expires_at: "2100-01-01" },
    { expires_at: "2026-02-30" },
  ];
  for (const first of broken) {
    for (const second of [{}, ...broken]) {
      const item = draft({ ...first, ...second });
      assert.equal(hasBlockingIssue(item, TODAY), true, JSON.stringify([first, second]));
      assert.notEqual(reviewReason(item, TODAY), null, JSON.stringify([first, second]));
    }
  }
});

test("날짜는 달과 날만 쓰고, 오늘에서 반년 넘게 떨어지면 연도를 붙인다", () => {
  const show = (date) => formatReviewDate(date, TODAY);
  assert.equal(show("2026-12-18"), "12월 18일");
  // 해가 바뀌어도 가까운 날짜는 헷갈리지 않는다
  assert.equal(show("2027-01-03"), "1월 3일");
  // 오늘에서 180일까지는 연도 없이
  assert.equal(show("2027-06-24"), "6월 24일");
  assert.equal(show("2027-06-25"), "2027년 6월 25일");
  assert.equal(show("2026-06-29"), "6월 29일");
  assert.equal(show("2026-06-28"), "2026년 6월 28일");
  // AI가 연도를 잘못 읽은 날짜
  assert.equal(show("2025-12-18"), "2025년 12월 18일");
});

test("저장할 수 없는 날짜도 오류 없이 보여 준다", () => {
  assert.equal(formatReviewDate("2026-02-30", TODAY), "2026년 2월 30일");
  assert.equal(formatReviewDate("1999-12-31", TODAY), "1999년 12월 31일");
  assert.equal(formatReviewDate("", TODAY), "");
});
