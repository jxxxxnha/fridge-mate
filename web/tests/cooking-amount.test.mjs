import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

// 요리 완료 사용량 칸에 처음 넣는 글자 (RECIPE-5)
const source = fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/lib/cooking-amount.ts"),
  "utf8",
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const mod = { exports: {} };
new Function("module", "exports", js)(mod, mod.exports);
const { completionItem, cookingStep, countUsedUp, formatAmount, formatCookingAmount, parseUsage, stepAmount } = mod.exports;

test("재고 단위로 바꾼 긴 소수는 소수 둘째 자리까지 줄인다", () => {
  assert.equal(formatCookingAmount(50 / 150), "0.33");
  assert.equal(formatCookingAmount(100 / 60), "1.67");
  assert.equal(formatCookingAmount(1.1 * 3), "3.3");
});

test("정수와 짧은 소수는 그대로 둔다", () => {
  assert.equal(formatCookingAmount(30), "30");
  assert.equal(formatCookingAmount(1.5), "1.5");
  assert.equal(formatCookingAmount(0.25), "0.25");
});

test("0.1보다 작은 양은 처음 나오는 숫자부터 두 자리를 남긴다", () => {
  // 1통이 2500g인 양배추 35g, 15g, 150g
  assert.equal(formatCookingAmount(35 / 2500), "0.014");
  assert.equal(formatCookingAmount(15 / 2500), "0.006");
  assert.equal(formatCookingAmount(150 / 2500), "0.06");
  assert.equal(formatCookingAmount(0.0999), "0.1");
  assert.equal(formatCookingAmount(2 / 500), "0.004");
  assert.equal(formatCookingAmount(0.0001), "0.0001");
  // 지수 표기(1e-7)가 되지 않는다
  assert.equal(formatCookingAmount(1e-7), "0.0000001");
});

test("양이 없으면 빈 칸, 0이면 0", () => {
  assert.equal(formatCookingAmount(null), "");
  assert.equal(formatCookingAmount(Number.NaN), "");
  assert.equal(formatCookingAmount(-1), "");
  assert.equal(formatCookingAmount(0), "0");
});

test("세는 단위는 ¼, ½, ¾로 딱 떨어질 때만 분수로 쓴다", () => {
  assert.equal(formatAmount(0.5, "개"), "½개");
  assert.equal(formatAmount(1.25, "모"), "1¼모");
  assert.equal(formatAmount(2.75, "큰술"), "2¾큰술");
  assert.equal(formatAmount(3, "마리"), "3마리");
  assert.equal(formatAmount(1 / 3, "개"), "0.33개");
  assert.equal(formatAmount(0, "개"), "0개");
});

test("통과 포기도 세는 단위라 분수로 쓰고, 아주 적은 양은 0으로 보이지 않는다", () => {
  assert.equal(formatAmount(0.5, "통"), "½통");
  assert.equal(formatAmount(1.25, "포기"), "1¼포기");
  assert.equal(formatAmount(35 / 2500, "통"), "0.014통");
  assert.deepEqual(["통", "포기"].map((unit) => cookingStep(1, unit)), [0.5, 0.5]);
  // 화면에 보인 양이 그대로 저장된다
  assert.deepEqual(completionItem({ ingredientId: 3, mode: "quantity", held: 1, unit: "통" }, 0.014),
    { ingredient_id: 3, mode: "quantity", quantity: 0.014, unit: "통" });
});

test("무게와 부피는 분수로 쓰지 않는다", () => {
  assert.equal(formatAmount(0.5, "g"), "0.5g");
  assert.equal(formatAmount(1.5, "L"), "1.5L");
  assert.equal(formatAmount(150, "ml"), "150ml");
});

test("[−] [+]가 움직이는 양은 단위와 레시피 양에 따라 다르다", () => {
  assert.deepEqual([150, 100, 99, 20, 19].map((quantity) => cookingStep(quantity, "g")), [50, 50, 10, 10, 1]);
  assert.equal(cookingStep(200, "ml"), 50);
  assert.equal(cookingStep(0.3, "kg"), 0.1);
  assert.deepEqual(["개", "모", "단", "대"].map((unit) => cookingStep(1, unit)), [0.5, 0.5, 0.5, 0.5]);
  assert.equal(cookingStep(0.25, "개"), 0.25);
  assert.deepEqual(["마리", "장", "쪽"].map((unit) => cookingStep(3, unit)), [1, 1, 1]);
  assert.equal(cookingStep(2, "큰술"), 0.5);
});

test("[−] [+]는 0과 보유량 사이에서만 움직이고, 어중간한 값은 가까운 눈금으로 간다", () => {
  assert.equal(stepAmount(150, 1, 50, 300), 200);
  assert.equal(stepAmount(150, -1, 50, 300), 100);
  assert.equal(stepAmount(137, 1, 50, 300), 150);
  assert.equal(stepAmount(137, -1, 50, 300), 100);
  assert.equal(stepAmount(0.33, 1, 0.25, 2), 0.5);
  assert.equal(stepAmount(280, 1, 50, 290), 290);
  assert.equal(stepAmount(290, -1, 50, 290), 250);
  assert.equal(stepAmount(0, -1, 50, 300), 0);
  // 0.1씩 열 번 눌러도 소수가 어긋나지 않는다
  let value = 0;
  for (let count = 0; count < 10; count += 1) value = stepAmount(value, 1, 0.1, 5);
  assert.equal(value, 1);
});

test("직접 넣은 양은 보유량까지만 받고, 숫자가 아니면 받지 않는다", () => {
  assert.equal(parseUsage("137", 300), 137);
  assert.equal(parseUsage(" 1,000 ", 2000), 1000);
  assert.equal(parseUsage("1,5", 3), 1.5);
  assert.equal(parseUsage(".5", 3), 0.5);
  assert.equal(parseUsage("0", 3), 0);
  assert.equal(parseUsage("999", 300), 300);
  for (const text of ["", "-1", "1e3", "가", "1.2.3", "."]) assert.equal(parseUsage(text, 300), null, text);
});

test("다 쓰게 되는 재고 줄을 소비기한이 빠른 것부터 센다", () => {
  assert.equal(countUsedUp([1, 2], 0), 0);
  assert.equal(countUsedUp([1, 2], 0.5), 0);
  assert.equal(countUsedUp([1, 2], 1), 1);
  assert.equal(countUsedUp([1, 2], 2.5), 1);
  assert.equal(countUsedUp([1, 2], 3), 2);
  assert.equal(countUsedUp([0.1, 0.2], 0.3), 2);
});

test("보유량을 다 써도 화면에 보인 양으로 보낸다", () => {
  const egg = { ingredientId: 1, mode: "quantity", held: 0.5, unit: "개" };
  // "all"로 보내면 창을 연 뒤에 새로 넣은 재고까지 모두 지워진다
  assert.deepEqual(completionItem(egg, 0.5), { ingredient_id: 1, mode: "quantity", quantity: 0.5, unit: "개" });
  assert.deepEqual(completionItem(egg, 0.25), { ingredient_id: 1, mode: "quantity", quantity: 0.25, unit: "개" });
  assert.deepEqual(completionItem(egg, 3), { ingredient_id: 1, mode: "quantity", quantity: 0.5, unit: "개" });
  assert.equal(completionItem(egg, 0), null);
});

test("단위를 바꿀 수 없는 재료만 전부로 보낸다", () => {
  const milk = { ingredientId: 2, mode: "all" };
  assert.deepEqual(completionItem(milk, 1), { ingredient_id: 2, mode: "all" });
  assert.equal(completionItem(milk, 0), null);
});
