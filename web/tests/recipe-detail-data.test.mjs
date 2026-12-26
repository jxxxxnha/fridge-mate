import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src");

function loadModule(relativePath, mocks, cache = new Map()) {
  if (cache.has(relativePath)) return cache.get(relativePath).exports;
  const source = fs.readFileSync(path.join(srcDir, `${relativePath}.ts`), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  cache.set(relativePath, mod);
  new Function("module", "exports", "require", js)(mod, mod.exports, (specifier) => {
    if (specifier === "server-only") return {};
    if (specifier in mocks) return mocks[specifier];
    if (specifier.startsWith("@/")) return loadModule(specifier.slice(2), mocks, cache);
    throw new Error(`읽지 못하는 경로: ${specifier}`);
  });
  return mod.exports;
}

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);

const egg = { id: 1, name: "달걀", category: "egg_dairy", is_basic_seasoning: false, ingredient_unit_conversions: [] };
const onion = {
  id: 2, name: "양파", category: "vegetable", is_basic_seasoning: false,
  ingredient_unit_conversions: [{ ingredient_id: 2, unit: "개", amount: 200, base_unit: "g" }],
};
const milk = { id: 3, name: "우유", category: "egg_dairy", is_basic_seasoning: false, ingredient_unit_conversions: [] };
const row = (id, ingredient, quantity, unit) => ({
  id, ingredient_id: ingredient.id, raw_text: ingredient.name, quantity, unit, is_optional: false, ingredient,
});

function clientFor(inventory, recipeIngredients = [row(1, onion, 0.5, "개"), row(2, egg, 2, "개"), row(3, milk, 0.3, "L")]) {
  const tables = {
    recipes: { title: "양파달걀볶음", image_url: null, servings: 1, steps: ["볶는다"] },
    recipe_ingredients: recipeIngredients,
    inventory,
    user_ingredient_prefs: [],
  };
  return {
    auth: { getUser: async () => ({ data: { user: { id: "a" } } }) },
    from(table) {
      const result = { data: tables[table], error: null };
      const query = {
        select() { return query; },
        eq() { return query; },
        order() { return query; },
        maybeSingle() { return Promise.resolve(result); },
        then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
      };
      return query;
    },
  };
}

const stock = (ingredient_id, quantity, unit, expires_at = null) => ({ ingredient_id, quantity, unit, expires_at });

async function detailWith(inventory, recipeIngredients) {
  const { getRecipeDetail } = loadModule("lib/recipe-detail-data", {
    "@/lib/supabase/server": { createClient: async () => clientFor(inventory, recipeIngredients) },
  });
  return getRecipeDetail(1);
}

test("레시피 원문을 보존하고 보유 판정에는 사전 재료 번호를 쓴다", async () => {
  const recipeRow = { ...row(1, onion, 0.5, "개"), raw_text: "●볶음: 햇양파 0.5개" };
  const detail = await detailWith([stock(2, 1, "개")], [recipeRow]);
  assert.equal(detail.have[0].rawText, recipeRow.raw_text);
  assert.equal(detail.have[0].name, "양파");
  assert.equal(detail.have[0].state, "enough");
});

test("필요한 양과 가진 양을 같은 기준 단위로 보여 주고 레시피 원래 단위는 괄호로 덧붙인다", async () => {
  const detail = await detailWith([stock(2, 80, "g")]);
  const onionRow = detail.missing.find((item) => item.name === "양파");
  assert.equal(onionRow.state, "short");
  assert.equal(onionRow.needed, "100g(0.5개)");
  assert.equal(onionRow.held, "80g");
});

test("환산한 합계는 소수 첫째 자리까지만 보여 준다", async () => {
  const detail = await detailWith([stock(3, 0.1, "L"), stock(3, 0.2, "L")]);
  const milkRow = detail.have.find((item) => item.name === "우유");
  assert.equal(milkRow.state, "enough");
  assert.equal(milkRow.needed, "300ml(0.3L)");
  assert.equal(milkRow.held, "300ml");
});

test("소비기한이 지난 재료는 가진 것으로 세지 않는다", async () => {
  const detail = await detailWith([stock(1, 10, "개", yesterday), stock(1, 1, "개", today)]);
  const eggRow = detail.missing.find((item) => item.name === "달걀");
  assert.equal(eggRow.state, "short");
  assert.equal(eggRow.needed, "2개");
  assert.equal(eggRow.held, "1개");
});

test("SNS 레시피에는 채널명과 확인한 영상 링크만 싣고, 영상을 꺼도 조리 순서는 그대로다", async () => {
  const recipe = {
    title: "전자레인지 두부칩", image_url: null, servings: null, steps: ["썬다", "가열한다"],
    source: "YouTube", source_id: "NdR28feqF8U",
  };
  const social = { video_url: "https://www.youtube.com/watch?v=NdR28feqF8U", channel_name: "채널", is_video_active: true };
  const detailOf = async (row) => {
    const client = clientFor([]);
    const { getRecipeDetail } = loadModule("lib/recipe-detail-data", {
      "@/lib/supabase/server": { createClient: async () => ({
        ...client,
        from: (table) => table === "recipes"
          ? { select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: row, error: null }) }
          : client.from(table),
      }) },
    });
    return getRecipeDetail(1);
  };

  const on = await detailOf({ ...recipe, social });
  assert.deepEqual(on.sns, { platform: "YouTube", channelName: "채널", videoUrl: social.video_url });
  const off = await detailOf({ ...recipe, social: { ...social, is_video_active: false } });
  assert.deepEqual(off, { ...on, sns: { ...on.sns, videoUrl: null } });
  assert.deepEqual(off.steps, recipe.steps);
  assert.equal((await detailOf({ ...recipe, source: "식품안전나라", source_id: "28", social: null })).sns, null);
});
