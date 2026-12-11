import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const source = fs.readFileSync(path.join(__dirname, "../src/lib/units.ts"), "utf8");
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const moduleUnderTest = { exports: {} };
new Function("module", "exports", js)(moduleUnderTest, moduleUnderTest.exports);
const { UNITS, convertToBase, compareAmounts } = moduleUnderTest.exports;

const amount = (quantity, unit, ingredientId = 1) => ({ ingredientId, quantity, unit });
const onionConversions = [
  { ingredient_id: 1, unit: "개", amount: 170, base_unit: "g" },
];

test("고정 단위를 기본 단위로 바꾼다", () => {
  assert.deepEqual(convertToBase(amount(1.5, "kg"), []), {
    status: "converted", quantity: 1500, unit: "g",
  });
  assert.deepEqual(convertToBase(amount(2, "큰술"), []), {
    status: "converted", quantity: 30, unit: "ml",
  });
});

test("재료별 환산표를 적용한다", () => {
  assert.deepEqual(convertToBase(amount(2, "개"), onionConversions), {
    status: "converted", quantity: 340, unit: "g",
  });
  assert.deepEqual(convertToBase(amount(2, "개", 2), onionConversions), {
    status: "converted", quantity: 2, unit: "개",
  });
});

test("없는 환산값과 수량을 구분한다", () => {
  assert.deepEqual(convertToBase(amount(1, "단"), []), { status: "unconvertible" });
  assert.deepEqual(convertToBase(amount(1, "스푼"), []), { status: "unconvertible" });
  assert.deepEqual(convertToBase(amount(1, "팩"), []), { status: "unconvertible" });
  assert.deepEqual(convertToBase(amount(null, null), []), { status: "no_quantity" });
});

test("필요한 양과 가진 양을 비교한다", () => {
  assert.equal(compareAmounts(amount(300, "g"), amount(200, "g"), []), "insufficient");
  assert.equal(compareAmounts(amount(2, "개"), amount(340, "g"), onionConversions), "sufficient");
  assert.equal(compareAmounts(amount(2, "개"), amount(200, "g"), onionConversions), "insufficient");
  assert.equal(compareAmounts(amount(2, "개"), amount(200, "g"), []), "incomparable");
  assert.equal(compareAmounts(amount(null, null), amount(200, "g"), []), "incomparable");
});

test("샘플 레시피의 단위가 모두 목록에 있다", () => {
  const recipes = JSON.parse(
    fs.readFileSync(path.join(__dirname, "../../supabase/seed-data/recipes.json"), "utf8"),
  );
  const usedUnits = new Set(recipes.flatMap((recipe) =>
    recipe.ingredients.map((ingredient) => ingredient.unit).filter((unit) => unit != null),
  ));
  for (const unit of usedUnits) assert.ok(UNITS.includes(unit), `${unit} is missing`);
});

test("단위 환산표의 단위가 모두 목록에 있고 바꿀 수 있다", () => {
  const rows = fs
    .readFileSync(path.join(__dirname, "../../supabase/seed-data/unit_conversions.csv"), "utf8")
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.split(","));
  for (const [name, unit, amountText, baseUnit] of rows) {
    assert.ok(UNITS.includes(unit), `${name} ${unit} is missing`);
    const conversions = [{ ingredient_id: 1, unit, amount: Number(amountText), base_unit: baseUnit }];
    assert.equal(convertToBase(amount(1, unit), conversions).status, "converted", `${name} ${unit}`);
  }
});
