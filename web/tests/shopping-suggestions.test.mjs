import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createLoader } from "./load-module.mjs";

async function render(loadRecipeData, recommendShopping) {
  const load = createLoader({
    "@/lib/recipe-recommendation-data": { loadRecipeData },
    "@/lib/shopping-recommendation": { hasShoppingInput: () => true, recommendShopping },
    "next/image": { default: () => null },
  });
  const { ShoppingSuggestions } = load("app/(tabs)/fridge/list/shopping-suggestions.tsx");
  return renderToStaticMarkup(await ShoppingSuggestions({ inventory: [], today: "2026-12-27" }));
}

test("늘어나는 요리가 없으면 숫자 대신 재료 조합 문구를 보여 준다", async () => {
  const html = await render(async () => ({}), () => [
    { ingredient_id: 1, name: "마늘", added_recipes: 7 },
    { ingredient_id: 2, name: "양파", added_recipes: 0 },
  ]);
  assert.match(html, /추천 요리 7개 늘어남/);
  assert.match(html, /지금 재료와 잘 어울림/);
  assert.doesNotMatch(html, /0개|만들 수 있는/);
});

test("빈 결과, 조회 실패, 계산 실패 때는 장보기 영역을 그리지 않는다", async (t) => {
  t.mock.method(console, "error", () => {});
  const fail = () => { throw new Error("실패"); };
  assert.equal(await render(async () => ({}), () => []), "");
  assert.equal(await render(fail, fail), "");
  assert.equal(await render(async () => ({}), fail), "");
});
