import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createLoader } from "./load-module.mjs";

// 직접 입력의 "자주 넣는 재료" (DESIGN-2). 사전에 없는 이름은 화면에서 말없이 빠지므로 여기서 잡는다
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { FREQUENT_INGREDIENTS } = createLoader()("app/(no-tabs)/add/manual/frequent-ingredients");

const names = new Set(
  fs
    .readFileSync(path.join(root, "supabase/seed-data/ingredients.csv"), "utf8")
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.split(",")[0]),
);

test("자주 넣는 재료는 모두 사전에 있는 이름이다", () => {
  assert.deepEqual(FREQUENT_INGREDIENTS.filter((name) => !names.has(name)), []);
});

test("자주 넣는 재료에 같은 이름이 두 번 없다", () => {
  assert.equal(new Set(FREQUENT_INGREDIENTS).size, FREQUENT_INGREDIENTS.length);
});
