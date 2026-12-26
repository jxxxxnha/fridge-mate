import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

// 남은 날 표기 (FIX-3). 재료 카드와 알림 문구가 같은 표기를 쓴다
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

const { formatDaysLeft, getDaysLeft, isNoExpiry } = loadModule("lib/expiry");

test("남은 날이 1일 이상이면 'N일 남음'이다", () => {
  assert.equal(formatDaysLeft(3), "3일 남음");
  assert.equal(formatDaysLeft(1), "1일 남음");
  assert.equal(formatDaysLeft(30), "30일 남음");
});

test("소비기한 당일은 '오늘까지'다", () => {
  assert.equal(formatDaysLeft(0), "오늘까지");
});

test("지난 재료는 'N일 지남'이다", () => {
  assert.equal(formatDaysLeft(-1), "1일 지남");
  assert.equal(formatDaysLeft(-15), "15일 지남");
});

test("소비기한이 비어 있으면 '소비기한 미등록'이다", () => {
  assert.equal(formatDaysLeft(null), "소비기한 미등록");
});

test("남은 날 계산과 이어 쓰면 날짜에 맞는 표기가 나온다", () => {
  const today = "2026-12-15";
  assert.equal(formatDaysLeft(getDaysLeft("2026-12-18", today)), "3일 남음");
  assert.equal(formatDaysLeft(getDaysLeft("2026-12-15", today)), "오늘까지");
  assert.equal(formatDaysLeft(getDaysLeft("2026-12-13", today)), "2일 지남");
  assert.equal(formatDaysLeft(getDaysLeft(null, today)), "소비기한 미등록");
});

test("소비기한도 사전 기본값도 없는 재료만 기한 없음이다", () => {
  const none = { shelf_life_fridge_days: null, shelf_life_freezer_days: null, shelf_life_room_days: null };
  assert.equal(isNoExpiry(null, none), true);
  // 소비기한을 직접 넣었으면 그 날짜를 보여 준다
  assert.equal(isNoExpiry("2026-12-18", none), false);
  // 다른 위치에라도 기본값이 있으면 "소비기한 미등록"이다
  assert.equal(isNoExpiry(null, { ...none, shelf_life_freezer_days: 30 }), false);
});
