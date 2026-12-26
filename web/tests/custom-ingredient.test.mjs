import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createLoader } from "./load-module.mjs";

// 사전에 없는 재료 직접 추가 (#303)
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
const load = createLoader();
const { hasSameName } = load("components/ingredient/search-ingredients");
const { CATEGORY_OPTIONS, DEFAULT_UNITS, MAX_NAME_LENGTH, nameProblem, withAdded } = load("lib/custom-ingredient");

const ROW = { id: 900, name: "인삼", default_unit: "g", storage_type: "fridge", shelf_life_fridge_days: null, shelf_life_freezer_days: null, shelf_life_room_days: null, ingredient_unit_conversions: [] };

function loadAction({ user = { id: "user-a" }, authError = null, rpc = { data: { status: "added", ingredient_id: 900 }, error: null } } = {}) {
  const calls = { rpc: [], revalidated: [], readIds: [] };
  const client = {
    auth: { getUser: async () => ({ data: { user }, error: authError }) },
    rpc: async (name, args) => {
      calls.rpc.push([name, args]);
      return rpc;
    },
    from(table) {
      assert.equal(table, "ingredients");
      const query = {
        select: () => query,
        eq: (column, value) => {
          assert.equal(column, "id");
          calls.readIds.push(value);
          return query;
        },
        single: async () => ({ data: ROW, error: null }),
      };
      return query;
    },
  };
  const { addCustomIngredient } = createLoader({
    "next/cache": { revalidatePath: (value) => calls.revalidated.push(value) },
    "@/lib/supabase/server": { createClient: async () => client },
  })("lib/custom-ingredient-actions");
  return { addCustomIngredient, calls };
}

const INPUT = { name: "인삼", category: "vegetable", defaultUnit: "g", storageType: "fridge" };

async function withoutLogs(run) {
  const logs = [];
  const original = console.error;
  console.error = (...args) => logs.push(args.join(" "));
  try {
    return { result: await run(), logs };
  } finally {
    console.error = original;
  }
}

test("똑같은 이름이나 별명이 있을 때만 추가 버튼을 숨긴다", () => {
  const ingredients = [{ id: 1, name: "달걀" }, { id: 2, name: "닭다리" }, { id: 3, name: "BBQ 소스" }];
  const aliases = [{ ingredient_id: 1, alias: "계란" }];
  assert.equal(hasSameName("계란", ingredients, aliases), true);
  assert.equal(hasSameName(" 달 걀 ", ingredients, aliases), true);
  assert.equal(hasSameName("bbq소스", ingredients, aliases), true);
  // 닭다리가 검색돼도 닭은 새로 추가할 수 있다
  assert.equal(hasSameName("닭", ingredients, aliases), false);
  assert.equal(hasSameName("인삼", ingredients, aliases), false);
});

test("이름은 글자가 있고 30자까지다", () => {
  assert.equal(nameProblem("인삼"), null);
  assert.equal(nameProblem("가".repeat(30)), null);
  assert.equal(nameProblem("가".repeat(31)), "이름은 30자까지");
  assert.equal(nameProblem("감".repeat(30).normalize("NFD")), null);
  assert.equal(nameProblem(" 12 "), "이름에 글자 없음");
  // 빈칸으로 보이는 한글 채움 문자, 안 보이는 하이픈과 빈칸
  for (const name of ["\u3164", "인\u00ad삼", "인\u200b삼"]) assert.equal(nameProblem(name), "추가할 수 없는 이름");
  assert.equal(nameProblem("인\t삼"), null);
});

test("화면의 분류, 단위, 이름 길이가 DB 조건과 같다", () => {
  const tables = fs.readFileSync(path.join(root, "supabase/migrations/20261208000000_mvp_tables.sql"), "utf8");
  const [, categories] = tables.match(/category text not null check \(category in \(([^)]*)\)/);
  assert.deepEqual(CATEGORY_OPTIONS.map(([code]) => code).sort(), categories.match(/\w+/g).sort());
  const [, units] = tables.match(/default_unit text not null check \(default_unit in \(([^)]*)\)/);
  assert.deepEqual([...DEFAULT_UNITS], units.match(/[^', ]+/g));
  const custom = fs.readFileSync(path.join(root, "supabase/migrations/20261227130000_custom_ingredients.sql"), "utf8");
  assert.ok(custom.includes(`char_length(name) between 1 and ${MAX_NAME_LENGTH}`));
});

test("방금 추가한 재료를 사전에 한 번만 붙인다", () => {
  const dictionary = [{ id: 1, name: "달걀" }];
  assert.deepEqual(withAdded(dictionary, [ROW]).map(({ id }) => id), [1, 900]);
  assert.deepEqual(withAdded([...dictionary, ROW], [ROW]).map(({ id }) => id), [1, 900]);
});

test("재료를 추가하고 사전에서 다시 읽은 값을 돌려준다", async () => {
  const { addCustomIngredient, calls } = loadAction();
  assert.deepEqual(await addCustomIngredient(INPUT), { ok: true, ingredient: ROW });
  assert.deepEqual(calls.rpc, [["add_custom_ingredient", { p_name: "인삼", p_category: "vegetable", p_default_unit: "g", p_storage_type: "fridge" }]]);
  assert.deepEqual(calls.readIds, [900]);
  assert.deepEqual(calls.revalidated, ["/my/ingredients"]);
});

test("로그인하지 않았거나 이름이 틀리면 DB에 넣지 않는다", async () => {
  const guest = loadAction({ user: null });
  assert.deepEqual(await guest.addCustomIngredient(INPUT), { ok: false, message: "로그인 필요", needsLogin: true });
  const bad = loadAction();
  assert.equal((await bad.addCustomIngredient({ ...INPUT, name: "!!" })).ok, false);
  assert.equal((await bad.addCustomIngredient({ ...INPUT, category: null })).ok, false);
  assert.deepEqual([...guest.calls.rpc, ...bad.calls.rpc], []);
});

test("추가에 실패하면 이유를 돌려주고 서버 기록에 이름을 남기지 않는다", async () => {
  for (const [code, message] of [["54000", "재료는 100개까지 추가 가능"], ["22023", "추가할 수 없는 이름"], ["08006", "추가 실패"]]) {
    const { addCustomIngredient } = loadAction({ rpc: { data: null, error: { code, message: "인삼", details: "인삼" } } });
    const { result, logs } = await withoutLogs(() => addCustomIngredient(INPUT));
    assert.deepEqual(result, { ok: false, message });
    assert.equal(logs.length, 1);
    assert.ok(!logs[0].includes("인삼"));
  }
});
