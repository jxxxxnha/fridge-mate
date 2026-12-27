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

const RECIPE = { title: "양파달걀볶음", image_url: null, servings: 1, source: "식품안전나라", steps: ["볶는다"] };
const ROWS = [row(1, onion, 0.5, "개"), row(2, egg, 2, "개"), row(3, milk, 0.3, "L")];

function clientFor(inventory, { recipe = RECIPE, rows = ROWS, links = [], prefs = [], groups = [] } = {}) {
  const tables = {
    recipes: recipe,
    recipe_ingredients: rows,
    my_recipe_ingredient_links: links,
    inventory,
    user_ingredient_prefs: prefs,
    user_excluded_groups: groups,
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

async function detailWith(inventory, more) {
  const { getRecipeDetail } = loadModule("lib/recipe-detail-data", {
    "@/lib/supabase/server": { createClient: async () => clientFor(inventory, more) },
  });
  return getRecipeDetail(1);
}

test("역할 열이 없는 DB에서도 레시피 상세 재료를 읽는다", async () => {
  const client = clientFor([stock(2, 1, "개")]);
  const originalFrom = client.from;
  client.from = (table) => {
    const query = originalFrom(table);
    if (table === "recipe_ingredients") {
      query.select = (columns) => {
        if (columns.includes("alternative_group")) {
          query.then = (resolve, reject) => Promise.resolve({
            data: null, error: { code: "42703", message: "column recipe_ingredients.alternative_group_minimum does not exist" },
          }).then(resolve, reject);
        }
        return query;
      };
    }
    return query;
  };
  const { getRecipeDetail } = loadModule("lib/recipe-detail-data", {
    "@/lib/supabase/server": { createClient: async () => client },
  });
  const detail = await getRecipeDetail(1);
  assert.equal(detail.title, RECIPE.title);
  assert.ok(detail.have.some((item) => item.name === "양파"));
});

test("레시피 원문을 보존하고 보유 판정에는 사전 재료 번호를 쓴다", async () => {
  const recipeRow = { ...row(1, onion, 0.5, "개"), raw_text: "●볶음: 햇양파 0.5개" };
  const detail = await detailWith([stock(2, 1, "개")], { rows: [recipeRow] });
  assert.equal(detail.have[0].rawText, recipeRow.raw_text);
  assert.equal(detail.have[0].name, "양파");
  assert.equal(detail.have[0].state, "enough");
});

test("대체 재료는 상세에서 한 줄로 보여 주고 하나만 보유해도 충족한다", async () => {
  const rows = [
    { ...row(1, onion, 1, "개"), alternative_group: "vegetable" },
    { ...row(2, egg, 1, "개"), alternative_group: "vegetable" },
  ];
  const missing = await detailWith([], { rows });
  assert.deepEqual(missing.missing.map((item) => item.rawText), ["양파 또는 달걀"]);
  const owned = await detailWith([stock(2, 1, "개")], { rows });
  assert.deepEqual(owned.have.map((item) => item.rawText), ["양파 또는 달걀"]);
  assert.deepEqual(owned.missing, []);
});

test("모듬 그룹의 필요 종류 수를 원문에 표시하고 제외 재료는 보유·사용량에서 뺀다", async () => {
  const rows = [onion, egg, milk].map((ingredient, index) => ({
    ...row(index + 1, ingredient, 1, "개"), alternative_group: "mixed", alternative_group_minimum: 2,
  }));
  const ordinary = await detailWith([stock(2, 1, "개"), stock(1, 1, "개")], { rows });
  assert.match(ordinary.have[0].rawText, /3종 중 2종 필요/);

  const excluded = await detailWith([stock(2, 1, "개"), stock(3, 1, "개")], {
    rows, prefs: [{ kind: "excluded", ingredient_id: 3 }],
  });
  assert.equal(excluded.have.length, 0);
  assert.match(excluded.missing[0].rawText, /2종 중 2종 필요/);
  assert.doesNotMatch(excluded.missing[0].rawText, /우유/);
  assert.ok(excluded.cookingIngredients.every((item) => item.ingredientId !== 3));
  const onlyOneCandidate = await detailWith([stock(2, 1, "개")], {
    rows, prefs: [{ kind: "excluded", ingredient_id: 1 }, { kind: "excluded", ingredient_id: 3 }],
  });
  assert.equal(onlyOneCandidate.have.length, 0);
  assert.match(onlyOneCandidate.missing[0].rawText, /1종 중 2종 필요/);
});

test("같은 재료가 두 번 필요하면 전체 수량으로 보유 여부를 판정한다", async () => {
  const rows = [row(1, milk, 150, "ml"), row(2, milk, 50, "ml")];
  const detail = await detailWith([stock(3, 150, "ml")], { rows });
  assert.equal(detail.have.length, 0);
  assert.equal(detail.missing.filter((item) => item.name === "우유").length, 2);
  assert.equal(detail.cookingIngredients[0].quantity, 200);
});

test("필요한 양과 가진 양을 같은 기준 단위로 보여 주고 레시피 원래 단위는 괄호로 덧붙인다", async () => {
  const detail = await detailWith([stock(2, 80, "g")]);
  const onionRow = detail.missing.find((item) => item.name === "양파");
  assert.equal(onionRow.state, "short");
  assert.equal(onionRow.needed, "100g(½개)");
  assert.equal(onionRow.held, "80g");
});

test("환산한 합계의 긴 소수는 보여 주지 않는다", async () => {
  const detail = await detailWith([stock(3, 0.1, "L"), stock(3, 0.2, "L")]);
  const milkRow = detail.have.find((item) => item.name === "우유");
  assert.equal(milkRow.state, "enough");
  assert.equal(milkRow.needed, "0.3L");
  // 0.1 + 0.2 = 0.30000000000000004
  assert.equal(milkRow.held, "0.3L");
});

test("소비기한이 지난 재료는 가진 것으로 세지 않는다", async () => {
  const detail = await detailWith([stock(1, 10, "개", yesterday), stock(1, 1, "개", today)]);
  const eggRow = detail.missing.find((item) => item.name === "달걀");
  assert.equal(eggRow.state, "short");
  assert.equal(eggRow.needed, "2개");
  assert.equal(eggRow.held, "1개");
});

test("레시피와 재고의 단위가 같으면 그 단위 그대로 견준다", async () => {
  const detail = await detailWith([stock(2, 1, "개"), stock(2, 0.5, "개")]);
  const onionRow = detail.have.find((item) => item.name === "양파");
  assert.equal(onionRow.needed, "½개");
  assert.equal(onionRow.held, "1½개");
});

test("출처를 넘기고, 조리 순서의 마침표 뒤 각주 글자는 뺀다", async () => {
  const steps = ["노릇하게 볶는다.a", "약한 불에 졸인다. b", "170℃에서 굽는다.", "비타민 C를 넣는다"];
  const detail = await detailWith([], { recipe: { ...RECIPE, steps } });
  assert.equal(detail.source, "식품안전나라");
  assert.deepEqual(detail.steps, ["노릇하게 볶는다.", "약한 불에 졸인다.", "170℃에서 굽는다.", "비타민 C를 넣는다"]);
});

test("팀이 쓴 레시피의 출처는 DB 값(team) 대신 앱 이름으로 넘긴다", async () => {
  const detail = await detailWith([], { recipe: { ...RECIPE, source: "team", source_id: "pork-kimchi-jjigae" } });
  assert.equal(detail.source, "냉마카세");
  assert.equal(detail.sns, null);
});

test("사용량은 재고 단위로 채우고 보유량과 재고 줄별 양을 같이 넘긴다", async () => {
  const detail = await detailWith([stock(2, 1, "개", today), stock(2, 2, "개")]);
  assert.deepEqual(detail.cookingIngredients, [{
    ingredientId: 2, name: "양파", mode: "quantity", unit: "개", quantity: 0.5, held: 3, stocks: [1, 2], recipeAmount: "½개",
  }]);
});

test("재고 단위가 레시피와 다르면 재고 단위로 바꾼 양을 괄호로 덧붙인다", async () => {
  const detail = await detailWith([stock(2, 2, "개")], { rows: [row(1, onion, 50, "g"), row(2, onion, 100, "g")] });
  const [item] = detail.cookingIngredients;
  assert.equal(item.quantity, 0.75);
  assert.equal(item.recipeAmount, "150g(¾개)");
});

test("재고 단위가 섞여 있으면 기준 단위로 합친다", async () => {
  const detail = await detailWith([stock(2, 1, "개"), stock(2, 50, "g")]);
  const [item] = detail.cookingIngredients;
  assert.deepEqual([item.unit, item.quantity, item.held, item.stocks], ["g", 100, 250, [200, 50]]);
});

test("단위를 바꿀 수 없는 재료는 전부 쓰거나 안 쓴 것으로만 넘긴다", async () => {
  const detail = await detailWith([stock(2, 1, "봉"), stock(2, 0.5, "봉"), stock(2, 200, "g")]);
  assert.deepEqual(detail.cookingIngredients, [{
    ingredientId: 2, name: "양파", mode: "all", recipeAmount: "½개", heldAmount: "1½봉, 200g", stockCount: 3,
  }]);
});

test("수량이 없는 재료는 보유로 보고 보유량은 적지 않는다", async () => {
  const detail = await detailWith([stock(2, null, "g")]);
  const onionRow = detail.have.find((item) => item.name === "양파");
  assert.equal(onionRow.state, "present");
  assert.equal(onionRow.held, null);
  assert.equal(detail.missing.some((item) => item.name === "양파"), false);
  assert.deepEqual(detail.cookingIngredients, [{
    ingredientId: 2, name: "양파", mode: "all", recipeAmount: "½개", heldAmount: null, stockCount: 1,
  }]);
});

test("수량이 있는 줄과 없는 줄이 같이 있으면 있는 줄만 더하고 전부 쓰거나 안 쓴 것으로만 넘긴다", async () => {
  // 있는 줄만 보면 부족하지만(필요 100g) 없는 줄에 얼마나 있는지 몰라서 부족하다고 하지 않는다
  const detail = await detailWith([stock(2, 50, "g"), stock(2, null, "g")]);
  const onionRow = detail.have.find((item) => item.name === "양파");
  assert.equal(onionRow.state, "present");
  assert.equal(onionRow.held, null);
  const [item] = detail.cookingIngredients;
  assert.deepEqual([item.mode, item.heldAmount, item.stockCount], ["all", "50g", 2]);
});

test("양념은 사용량에 넣지 않고 있다는 것만 알린다", async () => {
  const soy = { id: 9, name: "진간장", category: "sauce", is_basic_seasoning: false, ingredient_unit_conversions: [] };
  const rows = [row(1, soy, 1, "큰술")];
  const detail = await detailWith([stock(9, 100, "ml")], { rows });
  assert.deepEqual([detail.cookingIngredients, detail.hasSeasoning], [[], true]);
  assert.equal((await detailWith([])).hasSeasoning, false);
});

test("추천 카드가 부족으로 세는 재료는 상세에서도 부족한 재료다", async () => {
  const unlinked = (id, raw_text, is_unmatched_seasoning) =>
    ({ id, ingredient_id: null, raw_text, quantity: 10, unit: "g", is_optional: false, is_unmatched_seasoning, ingredient: null });
  const rows = [unlinked(1, "한천 10g", false), unlinked(2, "치자 10g", null), unlinked(3, "맛술 10g", true)];
  const split = ({ missing, unknown }) => [missing.map((item) => item.rawText), unknown.map((item) => item.rawText)];
  assert.deepEqual(split(await detailWith([], { rows })), [["한천 10g", "치자 10g"], ["맛술 10g"]]);

  // 직접 추가한 맛술은 냉장고에 있으면 보유, 없으면 부족이 아니라 기타 재료다
  const links = [{ recipe_ingredient_id: 3, ingredient_id: 901, name: "맛술", category: "sauce" }];
  assert.deepEqual(split(await detailWith([], { rows, links })), [["한천 10g", "치자 10g"], ["맛술 10g"]]);
  const held = await detailWith([stock(901, 100, "ml")], { rows, links });
  assert.deepEqual([held.have.map((item) => item.rawText), held.unknown], [["맛술 10g"], []]);
});

test("사전에 없는 재료를 이름이 같은 내 재료와 이어 보여 준다 (#303)", async () => {
  const unlinked = (id, raw_text, quantity, unit) => ({ id, ingredient_id: null, raw_text, quantity, unit, is_optional: false, ingredient: null });
  const rows = [row(1, egg, 1, "개"), unlinked(2, "인삼(50g)", 50, "g"), unlinked(3, "수삼 10g", 10, "g"), unlinked(4, "인삼(2뿌리)", 2, "뿌리")];
  const link = (recipe_ingredient_id) => ({ recipe_ingredient_id, ingredient_id: 900, name: "인삼", category: "vegetable" });

  const grams = await detailWith([stock(900, 100, "g")], { rows: rows.slice(0, 3), links: [link(2)] });
  const ginseng = grams.have.find((item) => item.name === "인삼");
  assert.deepEqual([ginseng.rawText, ginseng.needed, ginseng.held, ginseng.state], ["인삼(50g)", "50g", "100g", "enough"]);
  const fresh = grams.missing.find((item) => item.rawText === "수삼 10g");
  assert.deepEqual([fresh.state, fresh.needed, grams.unknown], ["unlisted", "10g", []]);
  assert.deepEqual(grams.cookingIngredients, [{
    ingredientId: 900, name: "인삼", mode: "quantity", unit: "g", quantity: 50, held: 100, stocks: [100], recipeAmount: "50g",
  }]);

  // 뿌리는 환산할 수 없어 "다 썼다"로만 처리한다
  const roots = await detailWith([stock(900, 100, "g")], { rows: [rows[3]], links: [link(4)] });
  assert.equal(roots.have[0].state, "present");
  assert.deepEqual(roots.cookingIngredients, [{
    ingredientId: 900, name: "인삼", mode: "all", recipeAmount: "2뿌리", heldAmount: "100g", stockCount: 1,
  }]);

  // 공식 재료와 이어진 행은 건드리지 않는다
  const official = await detailWith([stock(1, 2, "개")], { rows: [rows[0]], links: [link(1)] });
  assert.equal(official.have[0].name, "달걀");
});

test("고른 묶음에 든 재료는 냉장고에 있어도 가진 재료로 세지 않는다 (#285)", async () => {
  const stocks = [stock(1, 6, "개"), stock(2, 1, "개"), stock(3, 1, "L")];
  const names = (detail) => ({ have: detail.have.map(({ name }) => name).sort(), missing: detail.missing.map(({ name }) => name).sort() });
  const withGroup = await detailWith(stocks, { groups: [{ group_key: "dairy", off_ingredient_ids: [] }] });
  assert.deepEqual(names(withGroup), { have: ["달걀", "양파"], missing: ["우유"] });
  assert.ok(withGroup.cookingIngredients.every((item) => item.ingredientId !== 3));
  // 묶음에서 우유를 끄면 가진 재료다
  const withOff = await detailWith(stocks, { groups: [{ group_key: "dairy", off_ingredient_ids: [3] }] });
  assert.deepEqual(names(withOff), { have: ["달걀", "양파", "우유"], missing: [] });
});
