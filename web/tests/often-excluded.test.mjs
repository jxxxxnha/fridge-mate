import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createLoader } from "./load-module.mjs";

// 온보딩의 "자주 빼는 재료" (시안 14). 사전에 없는 이름은 화면에서 말없이 빠지고 사진이 없으면 빈칸이 되므로 여기서 잡는다
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const load = createLoader();
const { OFTEN_EXCLUDED } = load("app/(no-tabs)/onboarding/often-excluded");
const { getIngredientPhoto } = load("components/ingredient/ingredient-photos");

const names = new Set(
  fs
    .readFileSync(path.join(root, "supabase/seed-data/ingredients.csv"), "utf8")
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.split(",")[0]),
);

test("자주 빼는 재료는 모두 사전에 있고 사진이 있다", () => {
  assert.deepEqual(OFTEN_EXCLUDED.filter((name) => !names.has(name) || !getIngredientPhoto(name)), []);
});

test("자주 빼는 재료는 서로 다른 이름이고 한 줄에 세 개씩 꽉 찬다", () => {
  assert.equal(new Set(OFTEN_EXCLUDED).size, OFTEN_EXCLUDED.length);
  assert.equal(OFTEN_EXCLUDED.length % 3, 0);
});
