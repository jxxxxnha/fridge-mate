import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

const { emptySearchText } = createLoader()("app/(no-tabs)/onboarding/empty-search-text");

const lists = {
  picked: [{ id: 1, name: "달걀" }],
  nextStep: [{ id: 2, name: "간장" }],
  aliases: [{ ingredient_id: 1, alias: "계란" }, { ingredient_id: 2, alias: "진간장" }],
};

test("이미 고른 재료는 이름이나 별명으로 찾아도 없는 재료라고 하지 않는다", () => {
  assert.equal(emptySearchText("달걀", lists), "이미 선택한 재료");
  assert.equal(emptySearchText("계란", lists), "이미 선택한 재료");
});

test("다음 단계에서 고르는 양념은 그렇게 알려 준다", () => {
  assert.equal(emptySearchText("진간장", lists), "다음 단계에서 선택");
});

test("사전에 정말 없는 재료와 빈칸에는 따로 할 말이 없다", () => {
  assert.equal(emptySearchText("용과", lists), null);
  assert.equal(emptySearchText(" ", lists), null);
});
