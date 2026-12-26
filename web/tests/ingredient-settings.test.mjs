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

test("재료 번호 목록은 양의 정수 배열만 받고 겹치는 번호를 줄인다", () => {
  assert.deepEqual(idList.toIdList([]), []);
  assert.deepEqual(idList.toIdList([3, 1, 3]), [3, 1]);
  for (const bad of [null, undefined, "1,2", {}, [0], [-1], [1.5], ["1"], [null], Array(1001).fill(1)]) {
    assert.equal(idList.toIdList(bad), null);
  }
});

async function save(staples, excluded, { user = { id: "A" }, authError = null, error = null } = {}) {
  const calls = [];
  const revalidated = [];
  const { saveIngredientPrefs } = loadModule("app/(no-tabs)/my/ingredients/actions", {
    "next/cache": { revalidatePath: (...args) => revalidated.push(args.join(" ")) },
    "@supabase/supabase-js": { isAuthRetryableFetchError: (e) => e?.retryable === true },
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
    return { result: await saveIngredientPrefs(staples, excluded), calls, revalidated };
  } finally {
    console.error = originalError;
  }
}

test("두 목록을 DB 함수 하나로 한 번에 저장하고 추천 화면과 마이페이지 재료 설정 카드를 새로 그리게 한다", async () => {
  const { result, calls, revalidated } = await save([1, 2, 2], []);
  assert.deepEqual(result, { status: "saved" });
  assert.deepEqual(calls, [{ name: "update_ingredient_prefs", args: { p_staple_ids: [1, 2], p_excluded_ids: [] } }]);
  assert.deepEqual(revalidated, ["/my/ingredients", "/recipes", "/home", "/recipes/[id] page", "/my"]);
});

test("양식이 틀린 목록은 DB에 보내지 않는다", async () => {
  for (const [staples, excluded] of [[null, []], [[], undefined], [["1"], []], [[], [0]]]) {
    const { result, calls } = await save(staples, excluded);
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
