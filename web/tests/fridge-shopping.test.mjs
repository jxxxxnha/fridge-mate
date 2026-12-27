import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { createLoader } from "./load-module.mjs";

const model = JSON.parse(readFileSync(new URL("../src/lib/shopping-model.json", import.meta.url), "utf8"));
const ingredients = [...model.names, "물", "소금"].map((name, i) => ({
  name, id: i + 1, category: "other", owner_id: null, ingredient_aliases: [],
  is_basic_seasoning: name === "물" || name === "소금", is_always_available: name === "물",
}));

// 실제 목록 페이지에서 추천까지 연결한다. 목록을 읽은 직후 다른 기기에서 마늘을 소진한 상황이다.
async function openList(names, recipesReady = Promise.resolve()) {
  const calls = [];
  const stock = names.map((name, index) => {
    const ingredient = ingredients.find((row) => row.name === name);
    return { id: index + 1, ingredient_id: ingredient.id, ingredients: ingredient, quantity: 1, unit: "개", expires_at: null };
  });
  const from = (table) => {
    const secondRead = calls.includes(table);
    calls.push(table);
    const rows = {
      inventory: secondRead ? stock.filter((row) => row.ingredients.name !== "마늘") : stock,
      ingredients, recipes: [], recipe_ingredients: [], my_recipe_ingredient_links: [], user_ingredient_prefs: [], user_excluded_groups: [],
    }[table];
    return {
      select() { return this; },
      eq() { return this; },
      order() { return this; },
      async range(start, end) {
        if (table === "recipes") await recipesReady;
        return { data: rows.slice(start, end + 1), count: rows.length, error: null };
      },
    };
  };
  const client = { auth: { getUser: async () => ({ data: { user: { id: "a" } }, error: null }) }, from };
  const mocks = {
    "next/cache": { io: async () => {} },
    "next/image": { default: () => null },
    "@/lib/supabase/server": { createClient: async () => client },
    "@/lib/shopping-model.json": { default: model },
    "@/components/retry-button": {},
    "@/components/undo-toast": { UndoToast: () => null },
    "../fridge-list": { FridgeList: ({ items }) => `재고(${items.map((item) => item.name).join(",")})` },
    "../fridge-screen": { FridgeScreen: ({ children }) => createElement("div", null, children) },
    "../fridge-prompt": { FridgePrompt: () => null },
  };
  const load = createLoader(mocks);
  const base = "app/(tabs)/fridge/list";
  mocks["./shopping-suggestions"] = load(`${base}/shopping-suggestions.tsx`);
  const Page = load(`${base}/page.tsx`).default;
  const stream = await renderToReadableStream(createElement(Page, {}));
  return { stream, calls };
}

test("추천을 기다리지 않고 목록을 먼저 보내며, 목록에 있는 마늘을 다시 추천하지 않는다", { timeout: 5000 }, async () => {
  let release;
  const ready = new Promise((resolve) => { release = resolve; });
  const { stream, calls } = await openList(["두부", "김치", "돼지고기", "대파", "마늘"], ready);
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
  let html = "";
  try {
    while (!html.includes("재고(두부,김치,돼지고기,대파,마늘)")) {
      const chunk = await reader.read();
      assert.equal(chunk.done, false);
      html += chunk.value;
    }
    assert.doesNotMatch(html, /장보기 추천/);
  } finally {
    release();
  }
  let rest = "";
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) rest += chunk.value;
  assert.match(rest, /장보기 추천/);
  assert.doesNotMatch(rest, /마늘/);
  assert.equal(calls.filter((table) => table === "inventory").length, 1);
});

test("빈 냉장고와 양념만 있는 목록에서는 추천용 DB 조회를 생략한다", async () => {
  for (const names of [[], ["물", "소금"]]) {
    const { stream, calls } = await openList(names);
    const html = await new Response(stream).text();
    assert.ok(html.includes(`재고(${names.join(",")})`));
    assert.doesNotMatch(html, /장보기 추천/);
    assert.deepEqual(calls, ["inventory"]);
  }
});
