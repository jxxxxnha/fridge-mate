import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

// 재료 설정 저장 (MY-3)
const webDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadModule(relativePath, mocks = {}) {
  const source = fs.readFileSync(path.join(webDir, "src", `${relativePath}.ts`), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  new Function("module", "exports", "require", js)(mod, mod.exports, (specifier) => {
    if (specifier in mocks) return mocks[specifier];
    throw new Error(`읽지 못하는 경로: ${specifier}`);
  });
  return mod.exports;
}

const idList = loadModule("lib/ingredient-id-list");
const excludedGroups = loadModule("lib/excluded-groups", { "@/lib/ingredient-id-list": idList });

// Supabase처럼 한 번에 1000행까지만 돌려주는 가짜 연결
function readDictionary(tables, errors = {}) {
  const { getIngredientDictionary } = loadModule("lib/ingredient-dictionary", {
    "server-only": {},
    "@/lib/supabase/fetch-all-rows": loadModule("lib/supabase/fetch-all-rows"),
  });
  return getIngredientDictionary({
    from: (table) => ({
      select: (_columns, options) => ({
        order: (column) => ({
          range: async (from, to) => {
            if (errors[table]) return { data: null, error: errors[table], count: null };
            const rows = [...tables[table]].sort((a, b) => (a[column] < b[column] ? -1 : 1));
            const data = rows.slice(from, Math.min(to + 1, from + 1000));
            return { data, error: null, count: options?.count === "exact" ? rows.length : null };
          },
        }),
      }),
    }),
  });
}

test("재료 사전과 다른 이름이 1000행을 넘어도 끝까지 읽는다", async () => {
  const name = (index) => `재료${String(index).padStart(4, "0")}`;
  const { ingredients, aliases } = await readDictionary({
    ingredients: Array.from({ length: 1300 }, (_, index) => ({ id: index + 1, name: name(1299 - index) })),
    ingredient_aliases: Array.from({ length: 2100 }, (_, index) => ({ id: index + 1, ingredient_id: 1, alias: `별명${index + 1}` })),
  });
  assert.deepEqual(ingredients.data.map((item) => item.name), Array.from({ length: 1300 }, (_, index) => name(index)));
  assert.equal(new Set(aliases.data.map((item) => item.alias)).size, 2100);
});

test("사전이나 다른 이름을 읽지 못하면 오류를 그대로 알린다", async () => {
  const tables = { ingredients: [{ id: 1, name: "대파" }], ingredient_aliases: [] };
  const error = { message: "읽기 실패" };
  assert.equal((await readDictionary(tables, { ingredients: error })).ingredients.error, error);
  const result = await readDictionary(tables, { ingredient_aliases: error });
  assert.equal(result.aliases.error, error);
  assert.equal(result.ingredients.error, null);
});

test("재료 번호 목록은 양의 정수 배열만 받고 겹치는 번호를 줄인다", () => {
  assert.deepEqual(idList.toIdList([]), []);
  assert.deepEqual(idList.toIdList([3, 1, 3]), [3, 1]);
  for (const bad of [null, undefined, "1,2", {}, [0], [-1], [1.5], ["1"], [null], Array(1001).fill(1)]) {
    assert.equal(idList.toIdList(bad), null);
  }
});

async function save(staples, excluded, { user = { id: "A" }, authError = null, error = null, groups = [] } = {}) {
  const calls = [];
  const revalidated = [];
  const { saveIngredientPrefs } = loadModule("app/(no-tabs)/my/ingredients/actions", {
    "next/cache": { revalidatePath: (...args) => revalidated.push(args.join(" ")) },
    "@supabase/supabase-js": { isAuthRetryableFetchError: (e) => e?.retryable === true },
    "@/lib/excluded-groups": excludedGroups,
    "@/lib/shopping-list": { removeExcludedFromShoppingList: async () => {} },
    "@/lib/ingredient-id-list": idList,
    "@/lib/supabase/server": {
      createClient: async () => ({
        auth: { getUser: async () => ({ data: { user }, error: authError }) },
        rpc: async (name, args) => { calls.push({ name, args }); return { error }; },
      }),
    },
  });
  const originalError = console.error;
  console.error = () => {};
  try {
    return { result: await saveIngredientPrefs(staples, excluded, groups), calls, revalidated };
  } finally {
    console.error = originalError;
  }
}

test("두 목록과 묶음을 DB 함수 하나로 한 번에 저장하고 온보딩, 추천 화면, 마이페이지 재료 설정 카드를 새로 그리게 한다", async () => {
  const { result, calls, revalidated } = await save([1, 2, 2], [], { groups: [{ group_key: "egg", off_ingredient_ids: [3] }] });
  assert.deepEqual(result, { status: "saved" });
  assert.deepEqual(calls, [{ name: "update_ingredient_prefs", args: {
    p_staple_ids: [1, 2], p_excluded_ids: [], p_excluded_groups: [{ group_key: "egg", off_ingredient_ids: [3] }],
  } }]);
  assert.deepEqual(revalidated, ["/my/ingredients", "/onboarding", "/discover", "/recipes", "/shopping", "/home", "/recipes/[id] page", "/my"]);
});

test("양식이 틀린 목록은 DB에 보내지 않는다", async () => {
  for (const [staples, excluded] of [[null, []], [[], undefined], [["1"], []], [[], [0]]]) {
    const { result, calls } = await save(staples, excluded);
    assert.deepEqual(result, { status: "error", message: "저장 실패" });
    assert.deepEqual(calls, []);
  }
  // 묶음을 빠뜨린 요청을 "모두 풂"으로 보지 않는다
  for (const groups of [null, "egg", [{ group_key: "모름", off_ingredient_ids: [] }]]) {
    const { result, calls } = await save([], [], { groups });
    assert.deepEqual(result, { status: "error", message: "저장 실패" });
    assert.deepEqual(calls, []);
  }
});

test("로그인이 풀렸으면 로그인 필요, 그 밖의 실패는 저장 실패다", async () => {
  const needsLogin = { status: "error", message: "로그인 필요", needsLogin: true };
  const failed = { status: "error", message: "저장 실패" };
  assert.deepEqual((await save([], [], { user: null })).result, needsLogin);
  assert.deepEqual((await save([], [], { error: { code: "28000" } })).result, needsLogin);
  assert.deepEqual((await save([], [], { user: null, authError: { retryable: true, status: 503 } })).result, failed);
  for (const code of ["22023", "P0002", "PGRST202"]) {
    const { result, revalidated } = await save([], [], { error: { code } });
    assert.deepEqual(result, failed);
    assert.deepEqual(revalidated, []);
  }
});
