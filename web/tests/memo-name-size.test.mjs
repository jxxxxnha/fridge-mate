import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createLoader } from "./load-module.mjs";

// 홈 "오늘 먹을 것" 메모의 재료 이름 글자 크기 (DESIGN-4). 말줄임 대신 그 줄만 14px까지 줄인다
const { memoNameSize, textWidth, NAME_SIZE, NAME_MIN_SIZE } = createLoader()("app/(tabs)/home/memo-name-size");
const { formatDaysLeft } = createLoader()("lib/expiry");

const here = path.dirname(fileURLToPath(import.meta.url));
const csv = fs.readFileSync(path.join(here, "../../supabase/seed-data/ingredients.csv"), "utf8").replace(/^\uFEFF/, "");
const [header, ...lines] = csv.split(/\r?\n/).filter(Boolean);
const nameColumn = header.split(",").indexOf("name");
const DICTIONARY = lines.map((line) => line.split(",")[nameColumn]);

// 메모에 나오는 남은 날: 1~3일 남음, 오늘까지, 지남. 지난 날수가 두세 자리이면 글자가 길어진다
const SHORT_LABELS = [3, 2, 1, 0, -1, -9].map(formatDaysLeft);
const LABELS = [...SHORT_LABELS, ...[-10, -99, -100, -999].map(formatDaysLeft)];
const ROW = 146;
const ROOM = (label) => ROW - 8 - textWidth(label, 13);

test("메모 안에서 잰 폭과 맞는다 (SUITE 굵게)", () => {
  // 메모 안에서 잰 값: 피클링스파이스 96.97, 디존 머스타드 86.90, 오늘까지 45.27, 1일 지남 45.11, 10일 지남 53.14 (16px·13px)
  const near = (a, b) => Math.abs(a - b) < 0.2;
  assert.ok(near(textWidth("피클링스파이스", 16), 96.97));
  assert.ok(near(textWidth("디존 머스타드", 16), 86.9));
  assert.ok(near(textWidth("오늘까지", 13), 45.27));
  assert.ok(near(textWidth("1일 지남", 13), 45.11));
  assert.ok(near(textWidth("10일 지남", 13), 53.14));
});

test("짧은 이름은 16px 그대로다", () => {
  for (const name of ["두부", "우유", "대파", "팽이버섯", "애호박"]) {
    for (const label of LABELS) assert.equal(memoNameSize(name, label), NAME_SIZE, `${name} ${label}`);
  }
});

test("남은 날 옆에 들어가지 않는 이름은 그 줄만 조금 줄여 한 줄에 넣는다", () => {
  const size = memoNameSize("피클링스파이스", "1일 지남");
  assert.ok(size < NAME_SIZE && size >= 15, size);
  assert.ok(textWidth("피클링스파이스", size) <= ROOM("1일 지남") - 1);
});

test("사전 재료 309개는 남은 날이 한 자리이면 모두 14px 이상으로 남은 날 옆 한 줄에 들어간다", () => {
  assert.equal(DICTIONARY.length, 309);
  for (const name of DICTIONARY) {
    for (const label of SHORT_LABELS) {
      const size = memoNameSize(name, label);
      assert.ok(size >= NAME_MIN_SIZE && size <= NAME_SIZE, `${name} ${label} ${size}`);
      assert.ok(textWidth(name, size) <= ROOM(label), `${name} ${label} ${size}`);
    }
  }
});

test("사전 재료 이름은 어떤 남은 날과도 줄을 넘기지 않는다 (옆에 들어가거나, 남은 날이 내려가고 16px 한 줄)", () => {
  for (const name of DICTIONARY) {
    for (const label of LABELS) {
      const size = memoNameSize(name, label);
      const beside = textWidth(name, size) <= ROOM(label);
      assert.ok(beside || (size === NAME_SIZE && textWidth(name, NAME_SIZE) <= ROW), `${name} ${label} ${size}`);
    }
  }
});

test("14px로도 안 들어가면 16px로 두고 남은 날이 다음 줄로 내려간다", () => {
  // 지난 날수가 두 자리 이상이면 7자 이름(사전에서 가장 긴 이름)은 14px로도 옆에 안 들어간다
  assert.equal(memoNameSize("피클링스파이스", "10일 지남"), NAME_SIZE);
  assert.equal(memoNameSize("피클링스파이스", "120일 지남"), NAME_SIZE);
  // 사전에 없는 아주 긴 이름도 줄이지 않고 줄을 넘긴다
  assert.equal(memoNameSize("국내산 유기농 부침용 두부 대용량", "1일 지남"), NAME_SIZE);
});

test("크기는 소수 첫째 자리까지다", () => {
  for (const name of DICTIONARY) {
    const size = memoNameSize(name, "오늘까지");
    assert.equal(Math.round(size * 10) / 10, size);
  }
});
