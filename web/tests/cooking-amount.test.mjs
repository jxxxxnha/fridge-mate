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
const { formatCookingAmount } = mod.exports;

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
