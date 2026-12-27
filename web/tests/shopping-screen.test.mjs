import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createLoader } from "./load-module.mjs";

// 장보기 화면 (시안 v7 01 포스트잇, 02-5, 02-5-1, 02-6)

const json = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8"));
const model = json("../src/lib/shopping-model.json");
const { items, expected } = json("shopping-cases.json")[0];
const ingredients = [...model.names, "물", "소금"].map((name, i) => ({
  name, id: i + 1, category: "other", owner_id: null,
  is_basic_seasoning: name === "물" || name === "소금", is_always_available: name === "물",
}));
const idOf = (name) => ingredients.find((row) => row.name === name).id;

// 냉장고에 names가 있을 때의 장보기 추천을 그린다. recipes는 재료 이름 목록이다
async function openRecommendations(names, { recipes = [], listed = [], failOn } = {}) {
  const calls = [];
  const rows = {
    inventory: names.map((name) => ({ ingredient_id: idOf(name), ingredients: ingredients[idOf(name) - 1], quantity: 1, unit: "개", expires_at: null })),
    ingredients,
    recipes: recipes.map((_, i) => ({ id: i + 1, title: `요리 ${i + 1}`, image_url: null, source: "mfds", social: null })),
    recipe_ingredients: recipes.flatMap((list, i) => list.map((name, j) => ({
      id: i * 100 + j + 1, recipe_id: i + 1, ingredient_id: idOf(name), is_optional: false, recipe_name: null, raw_text: name,
      is_unmatched_seasoning: null, ingredient_role: null, alternative_group: null, alternative_group_minimum: null,
    }))),
    my_recipe_ingredient_links: [], user_ingredient_prefs: [], user_excluded_groups: [],
  };
  const from = (table) => {
    calls.push(table);
    return {
      select() { return this; },
      eq() { return this; },
      order() { return this; },
      range: async (start, end) => table === failOn
        ? { data: null, error: { message: "실패" } }
        : { data: rows[table].slice(start, end + 1), count: rows[table].length, error: null },
    };
  };
  const load = createLoader({
    "next/link": { default: ({ href, children }) => createElement("a", { href }, children) },
    "@/lib/supabase/server": { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "a" } }, error: null }) }, from }) },
    "@/lib/shopping-model.json": { default: model },
    "@/components/retry-button": { RetryButton: () => "[다시 시도]" },
    "@/components/ui/button": { buttonVariants: () => "" },
    "./shopping-screen": { Photo: () => null, Notice: ({ message, action }) => createElement("p", null, message, action) },
  });
  const { ShoppingRecommendations } = load("app/(tabs)/shopping/shopping-recommendations.tsx");
  const html = renderToStaticMarkup(await ShoppingRecommendations({ userId: "a", listedIds: listed.map(idOf), from: "list" }));
  return { html, calls, text: html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() };
}

const [a, b, c, zero] = expected;
const RECIPES = [[items[0], items[1], a], [items[0], a, c], [items[1], a, b], [items[0], items[1], b]];

test("늘어나는 요리가 많은 순서로 보여 주고, 0개인 재료는 넣지 않는다", async () => {
  const { html, text, calls } = await openRecommendations(items, { recipes: RECIPES });
  const links = [...html.matchAll(/href="\/shopping\/recipes\?id=(\d+)&amp;from=list"/g)].map(([, id]) => ingredients[id - 1].name);
  assert.ok(links.length > 0 && links.length < 5, text);
  assert.ok(!links.includes(zero));
  const counts = [...text.matchAll(/추천 요리 (\d+)개 늘어남/g)].map(([, n]) => Number(n));
  assert.equal(counts.length, links.length);
  assert.deepEqual(counts, [...counts].sort((x, y) => y - x));
  assert.ok(counts.every((n) => n > 0));
  assert.doesNotMatch(text, /잘 어울림/);
  // 재고는 한 번만 읽고 추천 계산에도 같은 재고를 쓴다
  assert.equal(calls.filter((table) => table === "inventory").length, 1);
});

test("이미 장보기 목록에 있는 재료는 추천하지 않는다", async () => {
  const before = await openRecommendations(items, { recipes: RECIPES });
  assert.match(before.html, new RegExp(`id=${idOf(a)}&`));
  const after = await openRecommendations(items, { recipes: RECIPES, listed: [a] });
  assert.doesNotMatch(after.html, new RegExp(`id=${idOf(a)}&`));
});

test("추천이 없으면 이유를 한 줄로 보여 준다", async (t) => {
  t.mock.method(console, "error", () => {});
  const empty = await openRecommendations([]);
  assert.match(empty.text, /등록된 재료 없음 재료 등록/);
  assert.deepEqual(empty.calls, ["inventory"]);
  // 모델에 넣을 재료가 없으면 레시피와 사전을 읽지 않는다
  const seasoning = await openRecommendations(["물", "소금"]);
  assert.match(seasoning.text, /지금 재료로 늘어나는 요리 없음/);
  assert.deepEqual(seasoning.calls, ["inventory"]);
  assert.match((await openRecommendations(items)).text, /지금 재료로 늘어나는 요리 없음/);
  for (const failOn of ["inventory", "recipes"]) {
    assert.match((await openRecommendations(items, { failOn })).text, /불러오지 못함\s*\[다시 시도\]/);
  }
});

test("조사는 받침에 맞춘다", () => {
  const { withJosa } = createLoader()("lib/josa");
  const cases = [["생강", "생강을", "생강으로"], ["양파", "양파를", "양파로"], ["콩나물", "콩나물을", "콩나물로"], ["A4", "A4를", "A4로"]];
  for (const [name, object, by] of cases) {
    assert.equal(withJosa(name, "을/를"), object);
    assert.equal(withJosa(name, "으로/로"), by);
  }
});

test("모르는 from은 냉장고 안으로 본다", () => {
  const { toShoppingOrigin, SHOPPING_ORIGINS } = createLoader()("lib/shopping-path");
  for (const from of Object.keys(SHOPPING_ORIGINS)) assert.equal(toShoppingOrigin(from), from);
  for (const from of [undefined, "", "my", ["home"], "toString", "//evil.example"]) assert.equal(toShoppingOrigin(from), "fridge");
});

test("자주 사는 재료는 많이 등록한 순서이고, 모자라면 기본 목록으로 채운다", () => {
  const { frequentShopping } = createLoader()("lib/shopping-frequent");
  const dictionary = ["양파", "대파", "두부", "우유", "소금", "물", "새우"].map((name, i) => ({
    id: i + 1, name, is_basic_seasoning: name === "소금", is_always_available: name === "물",
  }));
  const pick = (options) => frequentShopping({
    registeredIds: [], ingredients: dictionary, excludedIds: [], defaults: ["양파", "대파", "없는 재료"], count: 4, ...options,
  }).map(({ name }) => name);
  assert.deepEqual(pick({}), ["양파", "대파"]);
  assert.deepEqual(pick({ registeredIds: [4, 3, 3, 5, 6] }), ["두부", "우유", "양파", "대파"]);
  assert.deepEqual(pick({ registeredIds: [7, 7, 3], excludedIds: [7, 1] }), ["두부", "대파"]);
  assert.deepEqual(pick({ registeredIds: [1, 2, 3, 4, 7] }), ["양파", "대파", "두부", "우유"]);
});

test("포스트잇의 재료 이름은 한 줄에 들어가거나 13px 두 줄이다", () => {
  const memo = createLoader()("app/(tabs)/home/memo-name-size");
  const { noteNameSize, CELL_WIDTH } = createLoader({ "./memo-name-size": memo })("app/(tabs)/home/shopping-note-size");
  assert.deepEqual(noteNameSize("양파"), { size: 16, twoLines: false });
  const csv = readFileSync(new URL("../../supabase/seed-data/ingredients.csv", import.meta.url), "utf8");
  for (const name of csv.trim().split(/\r?\n/).slice(1).map((row) => row.split(",")[0])) {
    const { size, twoLines } = noteNameSize(name);
    if (twoLines) assert.ok(memo.textWidth(name, 13) <= CELL_WIDTH * 2, name);
    else assert.ok(size >= 14 && memo.textWidth(name, size) <= CELL_WIDTH, name);
  }
});

test("장보기 목록의 자석은 오늘과 어제의 다른 자석과 겹치지 않는다", () => {
  const { dailyMagnets } = createLoader()("lib/daily-magnets");
  for (const userId of ["", "a", "b", "11111111-1111-4111-8111-111111111111"]) {
    let yesterday = null;
    for (let day = 0; day < 60; day += 1) {
      const iso = new Date(Date.UTC(2026, 11, 1 + day)).toISOString().slice(0, 10);
      const today = dailyMagnets(iso, { userId });
      assert.equal(today.shopping.kind, "letter");
      const others = [today.memo, today.polaroid, ...(yesterday ? [yesterday.memo, yesterday.polaroid, yesterday.shopping] : [])];
      assert.ok(!others.some(({ file }) => file === today.shopping.file), `${iso} ${userId}`);
      if (yesterday) assert.ok(![today.memo.file, today.polaroid.file].includes(yesterday.shopping.file), `${iso} ${userId}`);
      yesterday = today;
    }
  }
});
