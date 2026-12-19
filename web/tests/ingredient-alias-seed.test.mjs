import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const source = fs.readFileSync(
  path.join(root, "web/src/components/ingredient/search-ingredients.ts"),
  "utf8",
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const mod = { exports: {} };
new Function("module", "exports", js)(mod, mod.exports);
const { searchIngredients } = mod.exports;

function readRows(filename) {
  return fs.readFileSync(path.join(root, "supabase/seed-data", filename), "utf8")
    .trim().split("\n").slice(1).map((line) => line.split(","));
}

const ingredients = readRows("ingredients.csv").map(([name], index) => ({
  id: index + 1,
  name,
}));
const idByName = new Map(ingredients.map(({ id, name }) => [name, id]));
const aliases = readRows("aliases.csv").map(([alias, name]) => ({
  alias,
  ingredient_id: idByName.get(name),
}));

test("시드의 모든 별명으로 연결된 재료를 검색할 수 있다", () => {
  for (const { alias, ingredient_id } of aliases) {
    assert.ok(ingredient_id, `${alias}: 사전에 없는 재료`);
    const results = searchIngredients(alias, ingredients, aliases);
    assert.ok(results.some(({ id }) => id === ingredient_id), `${alias}: 검색 실패`);
  }
});

test("새로 추가한 이명의 띄어쓰기를 무시하고 찾는다", () => {
  const results = searchIngredients("스위트아몬드", ingredients, aliases);
  assert.ok(results.some(({ name }) => name === "아몬드"));
});
