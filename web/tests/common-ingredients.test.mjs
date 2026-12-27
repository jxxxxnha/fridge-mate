import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createLoader } from "./load-module.mjs";

// 온보딩 "집에 있는 식재료"의 사진 표. 사전에 없거나 기본 양념인 이름은 화면에서 말없이 빠지므로 여기서 잡는다
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const load = createLoader();
const { COMMON_INGREDIENTS } = load("app/(no-tabs)/onboarding/common-ingredients");
const { getIngredientPhoto } = load("components/ingredient/ingredient-photos");

const [header, ...lines] = fs
  .readFileSync(path.join(root, "supabase/seed-data/ingredients.csv"), "utf8")
  .trim()
  .split(/\r?\n/)
  .map((line) => line.split(","));
const dictionary = new Map(
  lines.map((cells) => [cells[0], Object.fromEntries(header.map((key, index) => [key, cells[index]]))]),
);

test("자주 쓰는 재료는 모두 사전에 있고 사진이 있다", () => {
  assert.deepEqual(COMMON_INGREDIENTS.filter((name) => !dictionary.has(name) || !getIngredientPhoto(name)), []);
});

test("자주 쓰는 재료에 기본 양념과 물이 없다", () => {
  assert.equal(dictionary.get("소금").is_basic_seasoning, "true");
  assert.equal(dictionary.get("물").is_always_available, "true");
  assert.deepEqual(
    COMMON_INGREDIENTS.filter((name) => {
      const row = dictionary.get(name);
      return row.is_basic_seasoning !== "false" || row.is_always_available !== "false";
    }),
    [],
  );
});

test("자주 쓰는 재료는 서로 다른 이름이고 한 줄에 세 개씩 꽉 찬다", () => {
  assert.equal(new Set(COMMON_INGREDIENTS).size, COMMON_INGREDIENTS.length);
  assert.equal(COMMON_INGREDIENTS.length % 3, 0);
});
