import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

// 냉장고 목록 검색 (FRIDGE-4). 재료 이름이나 별명에 검색어가 들어 있는 재료만 남긴다
const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src");

function loadModule(relativePath) {
  const source = fs.readFileSync(path.join(srcDir, `${relativePath}.ts`), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  new Function("module", "exports", "require", js)(mod, mod.exports, (specifier) => {
    if (specifier.startsWith("@/")) return loadModule(specifier.slice(2));
    throw new Error(`읽지 못하는 경로: ${specifier}`);
  });
  return mod.exports;
}

const { filterBySearch, hasSearchQuery } = loadModule("app/(tabs)/fridge/fridge-search");

const egg = { id: 1, name: "달걀", aliases: ["계란"] };
const leek = { id: 2, name: "대파", aliases: [] };
const onion = { id: 3, name: "양파", aliases: [] };
const chicken = { id: 4, name: "닭가슴살", aliases: [] };
const tomato = { id: 5, name: "방울토마토", aliases: ["Cherry Tomato"] };
const items = [egg, leek, onion, chicken, tomato];
const ids = (list) => list.map((item) => item.id);

test("이름에 검색어가 들어 있는 재료만 남긴다", () => {
  assert.deepEqual(ids(filterBySearch(items, "달")), [1]);
  assert.deepEqual(ids(filterBySearch(items, "파")), [2, 3]);
});

test("별명으로도 찾는다", () => {
  assert.deepEqual(ids(filterBySearch(items, "계란")), [1]);
});

test("글자가 하나라도 다르면 찾지 않는다 (닭은 달걀을 찾지 않는다)", () => {
  assert.deepEqual(ids(filterBySearch(items, "닭")), [4]);
});

test("띄어쓰기와 영문 대소문자는 무시한다", () => {
  assert.deepEqual(ids(filterBySearch(items, "방울 토마토")), [5]);
  assert.deepEqual(ids(filterBySearch(items, "cherry")), [5]);
  assert.deepEqual(ids(filterBySearch(items, " 대 파 ")), [2]);
});

test("찾는 재료가 없으면 빈 목록이다", () => {
  assert.deepEqual(filterBySearch(items, "파인애플"), []);
});

test("검색어가 비었거나 띄어쓰기뿐이면 전체를 그대로 돌려준다", () => {
  assert.deepEqual(ids(filterBySearch(items, "")), [1, 2, 3, 4, 5]);
  assert.deepEqual(ids(filterBySearch(items, "   ")), [1, 2, 3, 4, 5]);
  assert.equal(hasSearchQuery(""), false);
  assert.equal(hasSearchQuery("  "), false);
  assert.equal(hasSearchQuery("달"), true);
});

test("받은 순서를 바꾸지 않고, 받은 목록을 고치지 않는다", () => {
  const sorted = [onion, leek];
  const result = filterBySearch(sorted, "파");
  assert.deepEqual(ids(result), [3, 2]);
  assert.notEqual(result, sorted);
  assert.deepEqual(ids(filterBySearch(sorted, "")), [3, 2]);
  assert.notEqual(filterBySearch(sorted, ""), sorted);
});
