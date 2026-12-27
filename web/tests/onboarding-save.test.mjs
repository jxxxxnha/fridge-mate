import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 온보딩 저장 (AUTH-3): 식재료, 양념, 못 먹는 재료를 DB 함수 하나로 저장하고 화면을 옮긴다.
// 하나라도 실패하면 모두 저장하지 않는 것은 DB 함수의 일이라 supabase/tests/onboarding_check.sql이 확인한다

async function complete(args, { user = { id: "A" }, status = "saved", error = null, groups = [], removedGroups = [] } = {}) {
  const calls = [];
  // redirect는 뒤의 코드를 실행하지 않으므로, 화면 버리기가 먼저인지 보려고 순서대로 적는다
  const steps = [];
  const { completeOnboarding } = createLoader({
    "next/cache": { revalidatePath: (...path) => steps.push(path.join(" ")) },
    "next/navigation": {
      RedirectType: { replace: "replace" },
      redirect: (to, type) => {
        steps.push(`redirect ${to} ${type}`);
        throw new Error("NEXT_REDIRECT");
      },
    },
    "@/lib/supabase/server": {
      createClient: async () => ({
        auth: { getUser: async () => ({ data: { user } }) },
        rpc: async (name, params) => {
          calls.push({ name, params });
          return { data: error ? null : { status }, error };
        },
      }),
    },
  })("app/(no-tabs)/onboarding/actions");
  const originalError = console.error;
  console.error = () => {};
  try {
    const result = await completeOnboarding(...args, groups, removedGroups).catch((thrown) => {
      if (thrown.message !== "NEXT_REDIRECT") throw thrown;
      return "redirected";
    });
    return { result, calls, steps };
  } finally {
    console.error = originalError;
  }
}

const REFRESHED = ["/fridge layout", "/home", "/recipes", "/recipes/[id] page", "/my", "/discover"];

test("고른 식재료를 양념, 못 먹는 재료와 함께 번호만 한 번에 보낸다", async () => {
  const { result, calls } = await complete([[3, 1, 3], [7], [9], [8], [5, 5], "/recipes"]);
  assert.equal(result, "redirected");
  assert.deepEqual(calls, [{
    name: "complete_onboarding",
    params: {
      p_ingredient_ids: [3, 1], p_staple_ids: [7], p_excluded_ids: [9],
      // 온보딩에서 직접 뺀 것만 지운다
      p_removed_staple_ids: [8], p_removed_excluded_ids: [5],
      p_excluded_groups: [], p_removed_group_keys: [],
    },
  }]);
});

test("저장하면 냉장고와 홈이 새 재료를 보여 주게 하고 나서 화면을 옮긴다", async () => {
  assert.deepEqual((await complete([[1], [], [], [], [], "/recipes"])).steps, [...REFRESHED, "redirect /recipes replace"]);
});

test("아무것도 고르지 않아도 마칠 수 있다", async () => {
  const { result, calls } = await complete([[], [], [], [], [], null]);
  assert.equal(result, "redirected");
  assert.deepEqual(calls[0].params, {
    p_ingredient_ids: [], p_staple_ids: [], p_excluded_ids: [], p_removed_staple_ids: [], p_removed_excluded_ids: [],
    p_excluded_groups: [], p_removed_group_keys: [],
  });
});

test("[완료]를 두 번 눌러 이미 마친 뒤여도 오류 없이 화면을 옮긴다", async () => {
  assert.equal((await complete([[1], [], [], [], [], null], { status: "already_onboarded" })).result, "redirected");
});

test("양식이 틀린 목록은 DB에 보내지 않는다", async () => {
  for (const lists of [
    [null, [], [], [], []], [["1"], [], [], [], []], [[0], [], [], [], []], [[], undefined, [], [], []], [[], [], [-1], [], []],
    [[], [], [], undefined, []], [[], [], [], [], ["1"]],
  ]) {
    const { result, calls } = await complete([...lists, null]);
    assert.deepEqual(result, { status: "error", message: "저장 실패" });
    assert.deepEqual(calls, []);
  }
});

test("고른 묶음은 코드와 끈 재료만 보내고, 푼 묶음은 코드만 보낸다", async () => {
  const { calls } = await complete([[], [], [], [], [], null], {
    // 화면이 다른 값을 더 보내도 DB에는 두 값만 간다
    groups: [{ group_key: "seafood", off_ingredient_ids: [12, 12], name: "해산물" }],
    removedGroups: ["egg"],
  });
  assert.deepEqual(calls[0].params.p_excluded_groups, [{ group_key: "seafood", off_ingredient_ids: [12] }]);
  assert.deepEqual(calls[0].params.p_removed_group_keys, ["egg"]);
});

test("양식이 틀린 묶음은 DB에 보내지 않는다", async () => {
  const seafood = { group_key: "seafood", off_ingredient_ids: [] };
  for (const lists of [
    { groups: null }, { groups: [null] }, { groups: [{ group_key: "seafood" }] }, { groups: [{ group_key: "모름", off_ingredient_ids: [] }] },
    { groups: [seafood, seafood] }, { groups: [{ group_key: "egg", off_ingredient_ids: ["1"] }] },
    { removedGroups: null }, { removedGroups: ["모름"] }, { removedGroups: [1] },
  ]) {
    const { result, calls } = await complete([[], [], [], [], [], null], lists);
    assert.deepEqual(result, { status: "error", message: "저장 실패" }, JSON.stringify(lists));
    assert.deepEqual(calls, []);
  }
});

test("저장에 실패하면 이유를 돌려주고 화면을 옮기지 않는다", async () => {
  const needsLogin = { status: "error", message: "로그인 필요", needsLogin: true };
  const failed = { status: "error", message: "저장 실패" };
  assert.deepEqual((await complete([[1], [], [], [], [], null], { user: null })).result, needsLogin);
  assert.deepEqual((await complete([[1], [], [], [], [], null], { error: { code: "28000" } })).result, needsLogin);
  // 22023 받을 수 없는 재료, 23502 수량을 비울 수 없는 DB, PGRST202 새 함수가 아직 없는 DB
  for (const code of ["22023", "P0002", "23502", "PGRST202"]) {
    const { result, steps } = await complete([[1], [], [], [], [], null], { error: { code } });
    assert.deepEqual(result, failed);
    assert.deepEqual(steps, []);
  }
});
