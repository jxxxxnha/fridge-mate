import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createLoader } from "./load-module.mjs";

// 재료 카드의 사진 (DESIGN-1). 이름을 잘못 적거나 파일을 빠뜨리면 화면에서는 빈자리로만 보여서 여기서 잡는다
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { getIngredientPhoto } = createLoader()("components/ingredient/ingredient-photos");

const names = fs
  .readFileSync(path.join(root, "supabase/seed-data/ingredients.csv"), "utf8")
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((line) => line.split(",")[0]);
const files = fs.readdirSync(path.join(root, "web/public/ingredients"));

test("사진 파일과 사전의 재료 이름이 하나씩 짝이 맞는다", () => {
  const used = names.map(getIngredientPhoto).filter((photo) => photo !== null);
  assert.deepEqual(used.toSorted(), files.map((file) => `/ingredients/${file}`).toSorted());
});

test("사진이 없는 재료는 null이다", () => {
  assert.equal(getIngredientPhoto("직접 입력한 재료"), null);
  assert.equal(getIngredientPhoto(""), null);
  assert.equal(getIngredientPhoto("constructor"), null);
});
