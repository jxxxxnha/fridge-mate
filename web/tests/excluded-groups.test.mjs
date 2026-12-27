import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createLoader } from "./load-module.mjs";

// 못 먹는 재료 묶음 (#285). 사전에 없는 이름은 말없이 빠지지 않고 레시피에 남으므로 여기서 잡는다
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { EXCLUDED_GROUPS, resolveExcludedIds } = createLoader()("lib/excluded-groups");
const membersOf = (key) => EXCLUDED_GROUPS.find((group) => group.key === key).members;

const dictionary = fs
  .readFileSync(path.join(root, "supabase/seed-data/ingredients.csv"), "utf8")
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((line, index) => {
    const [name, category] = line.split(",");
    return { id: index + 1, name, category };
  });
const idOf = (name) => dictionary.find((item) => item.name === name).id;
const namesOf = (ids) => ids.map((id) => dictionary[id - 1].name);

test("묶음에 든 재료는 모두 사전에 있고, 한 묶음에 두 번 들지 않는다", () => {
  const names = new Set(dictionary.map(({ name }) => name));
  for (const { name, members } of EXCLUDED_GROUPS) {
    assert.deepEqual(members.filter((member) => !names.has(member)), [], name);
    assert.equal(new Set(members).size, members.length, name);
  }
});

test("해산물은 소분류 네 개에 멍게를 더한 54개다", () => {
  const parts = ["fish", "crustacean", "shellfish", "cephalopod"].flatMap(membersOf);
  assert.deepEqual(new Set(membersOf("seafood")), new Set([...parts, "멍게"]));
  assert.equal(membersOf("seafood").length, 54);
});

// 사전에 재료를 새로 넣고 묶음에 넣는 것을 잊으면, 그 묶음을 고른 사람에게 새 재료가 든 레시피가 나온다.
// 이 시험이 실패하면 excluded-groups.ts의 묶음에 넣거나, 넣지 않을 재료면 아래에 적는다
test("해산물, 고기, 달걀·유제품, 콩, 곡물 분류의 재료는 묶음에 들거나 넣지 않기로 정한 것이다", () => {
  const notGrouped = {
    seafood: ["김", "다시마", "매생이", "미역", "톳나물"],
    meat: [],
    egg_dairy: [],
    tofu_bean: ["팥"],
    grain_noodle: [
      "감자전분", "귀리", "누룽지", "당면", "떡국떡", "떡볶이떡", "메밀가루", "밥", "베이킹파우더", "쌀", "쌀가루", "쌀국수",
      "전분", "조랭이떡", "찹쌀", "찹쌀가루", "현미",
    ],
  };
  const grouped = new Set(EXCLUDED_GROUPS.flatMap(({ members }) => members));
  for (const [category, expected] of Object.entries(notGrouped)) {
    const actual = dictionary.filter((item) => item.category === category && !grouped.has(item.name)).map(({ name }) => name);
    assert.deepEqual(actual.sort(), [...expected].sort(), category);
  }
});

test("묶음 코드는 DB가 받는 코드와 같다", () => {
  const sql = fs.readFileSync(path.join(root, "supabase/migrations/20261228220000_excluded_groups.sql"), "utf8");
  const allowed = sql.match(/group_key in \(([^)]+)\)/)[1].match(/[a-z]+/g);
  assert.deepEqual(EXCLUDED_GROUPS.map(({ key }) => key).sort(), allowed.sort());
});

test("묶음을 재료 번호로 풀고, 하나씩 고른 재료와 합친다", () => {
  const ids = resolveExcludedIds([idOf("오이"), idOf("굴")], [{ group_key: "shellfish", off_ingredient_ids: [] }], dictionary);
  assert.deepEqual(new Set(namesOf(ids)), new Set(["오이", ...membersOf("shellfish")]));
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(!namesOf(ids).includes("새우"));
});

test("묶음에서 끈 재료는 빠지지 않는다", () => {
  const ids = resolveExcludedIds([], [{ group_key: "seafood", off_ingredient_ids: [idOf("멸치")] }], dictionary);
  assert.equal(ids.length, 53);
  assert.ok(!ids.includes(idOf("멸치")));
});

test("한 묶음에서 꺼도 하나씩 골랐거나 다른 묶음에 들어 있으면 빠진다", () => {
  const off = [{ group_key: "egg", off_ingredient_ids: [idOf("카스텔라"), idOf("마요네즈")] }];
  assert.ok(resolveExcludedIds([idOf("마요네즈")], off, dictionary).includes(idOf("마요네즈")));
  const withWheat = resolveExcludedIds([], [...off, { group_key: "wheat", off_ingredient_ids: [] }], dictionary);
  assert.ok(withWheat.includes(idOf("카스텔라")));
  assert.ok(!withWheat.includes(idOf("마요네즈")));
});

test("모르는 묶음은 기록을 남기고, 나머지는 그대로 뺀다", (t) => {
  const log = t.mock.method(console, "error", () => {});
  const ids = resolveExcludedIds([], [{ group_key: "unknown", off_ingredient_ids: [] }, { group_key: "sesame", off_ingredient_ids: [] }], dictionary);
  assert.equal(ids.length, membersOf("sesame").length);
  assert.equal(log.mock.callCount(), 1);
});
