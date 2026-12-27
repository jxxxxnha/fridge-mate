import assert from "node:assert/strict"
import test from "node:test"
import { createLoader } from "./load-module.mjs"

// 레시피 넘겨 보기(/discover)의 불러오기. 추천 목록의 시험은 recipe-recommendation-data.test.mjs에 있다

/** Supabase처럼 한 번에 1000행까지만 돌려주는 가짜 연결 */
function fakeClient(tables, { userId = "a", errors = {} } = {}) {
  return {
    auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null }, error: null }) },
    from(table) {
      let rows = tables[table] ?? []
      let withCount = false
      let range = [0, Infinity]
      const result = () => errors[table]
        ? { data: null, error: errors[table] }
        : { data: rows.slice(range[0], Math.min(range[1] + 1, range[0] + 1000)), error: null, count: withCount ? rows.length : null }
      const query = {
        select(_columns, options) { withCount = options?.count === "exact"; return query },
        eq(column, value) { rows = rows.filter((row) => row[column] === value); return query },
        order(column) { rows = [...rows].sort((a, b) => a[column] - b[column]); return query },
        range(from, to) { range = [from, to]; return query },
        maybeSingle: async () => { const { data, error } = result(); return { data: data?.[0] ?? null, error } },
        then(resolve, reject) { return Promise.resolve(result()).then(resolve, reject) },
      }
      return query
    },
  }
}

const NAMES = { 1: "달걀", 2: "대파", 3: "물", 4: "간장", 5: "새우", 6: "두부", 7: "쌈장" }

function tables({ recipes, inventory = [], excluded = [], onboardedAt = null, profiles }) {
  return {
    inventory: inventory.map((ingredient_id) => ({
      user_id: "a", status: "active", ingredient_id, quantity: 1, unit: "개", expires_at: null,
    })),
    user_excluded_groups: [],
    user_ingredient_prefs: excluded.map((ingredient_id) => ({ user_id: "a", ingredient_id, kind: "excluded" })),
    profiles: profiles ?? [{ id: "a", onboarded_at: onboardedAt }],
    ingredients: Object.entries(NAMES).map(([id, name]) => ({
      id: Number(id), name, is_basic_seasoning: name === "물" || name === "간장", is_always_available: name === "물",
    })),
    recipes: recipes.map(({ id, image_url = `https://example.com/${id}.png`, is_recommendable = true, social = null }) => ({
      id, title: `레시피${id}`, image_url, source: "식품안전나라", is_recommendable, social,
    })),
    recipe_ingredients: recipes.flatMap(({ id, items = [1] }) => items.map((item) => ({
      recipe_id: id, is_optional: false, recipe_name: null, raw_text: "", is_unmatched_seasoning: null,
      ...(typeof item === "number" ? { ingredient_id: item } : item),
    }))).map((row, index) => ({ id: index + 1, ...row })),
    my_recipe_ingredient_links: [],
  }
}

function loadData(client) {
  return createLoader({ "@/lib/supabase/server": { createClient: async () => client } })("lib/recipe-recommendation-data")
}

const discover = (options, seenIds, clientOptions) => loadData(fakeClient(tables(options), clientOptions)).getDiscoverRecipes(seenIds)
const ids = ({ recipes }) => recipes.map((recipe) => recipe.recipe_id)
const many = (count, options) => Array.from({ length: count }, (_, index) => ({ id: index + 1, ...options }))

test("냉장고가 비어도 10개씩, 끝까지 겹치지 않게 준다", async () => {
  const recipes = many(35)
  const seen = []
  const sizes = []
  let page
  do {
    page = await discover({ recipes }, seen)
    sizes.push(page.recipes.length)
    seen.push(...ids(page))
  } while (page.has_more)
  assert.deepEqual(sizes, [10, 10, 10, 5])
  assert.deepEqual([...seen].sort((a, b) => a - b), recipes.map(({ id }) => id))
  assert.deepEqual(await discover({ recipes }, seen), {
    recipes: [], has_more: false, hidden_ids: [], alternative_ingredients: {}, needs_onboarding: true,
  })
})

test("남은 레시피가 딱 10개면 더 없다고 알린다", async () => {
  assert.equal((await discover({ recipes: many(10) })).has_more, false)
  assert.equal((await discover({ recipes: many(11) })).has_more, true)
})

test("냉장고가 비면 순서를 섞는다", async (t) => {
  const recipes = many(5)
  // 늘 0이면 맨 앞이 맨 뒤로 간다. 섞지 않으면 번호 순서 그대로다
  t.mock.method(Math, "random", () => 0)
  const shuffled = ids(await discover({ recipes }))
  assert.notDeepEqual(shuffled, [1, 2, 3, 4, 5])
  assert.deepEqual([...shuffled].sort(), [1, 2, 3, 4, 5])
})

test("재료가 있으면 추천 순서대로 먼저 주고 나머지를 이어 준다", async () => {
  // 2, 4, 6…은 달걀만 들어 추천이고 12는 대파가 부족해 추천의 끝이다. 홀수는 두부와 대파라 추천이 아니다
  const recipes = many(24).map(({ id }) => ({ id, items: id === 12 ? [1, 2] : id % 2 ? [6, 2] : [1] }))
  const options = { recipes, inventory: [1] }
  const { getRecipeRecommendations } = loadData(fakeClient(tables(options)))
  const recommended = ids(await getRecipeRecommendations())
  assert.equal(recommended.length, 12)
  assert.equal(recommended.at(-1), 12)

  const first = ids(await discover(options))
  assert.deepEqual(first, recommended.slice(0, 10))
  const second = ids(await discover(options, first))
  assert.deepEqual(second.slice(0, 2), recommended.slice(10))
  assert.ok(second.slice(2).every((id) => id % 2 === 1))
})

test("추천에서 뺀 레시피, 못 먹는 재료가 든 레시피, 사진이 없는 레시피는 넣지 않는다", async () => {
  const recipes = [
    { id: 1 },
    { id: 2, is_recommendable: false },
    { id: 3, social: { is_trending: false, is_recommendable: false } },
    { id: 4, items: [1, 5] },
    // 선택 재료로 든 새우도 뺀다
    { id: 5, items: [1, { ingredient_id: 5, is_optional: true }] },
    { id: 6, image_url: null },
    // 양념만 든 레시피는 카드에 보여 줄 재료가 없다. 추천에서도 빠진다
    { id: 7, items: [3, 4] },
  ]
  // 냉장고가 비었을 때와 있을 때 모두 같다
  assert.deepEqual(ids(await discover({ recipes, excluded: [5] })), [1])
  assert.deepEqual(ids(await discover({ recipes, excluded: [5], inventory: [1] })), [1])
  assert.deepEqual(ids(await discover({ recipes })).sort(), [1, 4, 5])
})

test("보는 사이 못 먹는 재료를 고르면 그 뒤로 그 재료가 든 레시피가 없고, 본 레시피도 다시 나오지 않는다", async () => {
  const recipes = many(30).map(({ id }) => ({ id, items: id % 3 === 0 ? [1, 5] : [1] }))
  const seen = ids(await discover({ recipes }))
  const next = [...seen]
  let page
  do {
    page = await discover({ recipes, excluded: [5] }, next)
    assert.ok(ids(page).every((id) => id % 3 !== 0))
    next.push(...ids(page))
  } while (page.has_more)
  assert.equal(new Set(next).size, next.length)
  // 이미 본 카드 가운데 새우가 든 것은 화면이 이 번호로 뺀다. 첫 화면도 같은 번호를 받는다
  const shrimp = recipes.map(({ id }) => id).filter((id) => id % 3 === 0)
  assert.deepEqual(page.hidden_ids, shrimp)
  assert.deepEqual((await discover({ recipes, excluded: [5] })).hidden_ids, shrimp)
})

test("해산물을 고르거나 풀면 새 카드와 이미 본 카드 모두 대체 재료를 다시 표시한다", async () => {
  const { withoutHidden } = createLoader()("lib/discover-cards")
  const data = tables({ recipes: [{
    id: 1,
    items: [{ ingredient_id: 5, alternative_group: "protein" }, { ingredient_id: 6, alternative_group: "protein" }],
  }] })
  const { getDiscoverRecipes } = loadData(fakeClient(data))
  const first = await getDiscoverRecipes()
  assert.deepEqual(first.recipes[0].ingredients, ["새우", "두부"])

  data.user_excluded_groups = [{ user_id: "a", group_key: "seafood", off_ingredient_ids: [] }]
  const filtered = await getDiscoverRecipes()
  assert.deepEqual(filtered.recipes[0].ingredients, ["두부"])
  const next = await getDiscoverRecipes([1])
  assert.deepEqual(next.recipes, [])
  const restored = withoutHidden(first.recipes, 0, next.hidden_ids, next.alternative_ingredients)
  assert.deepEqual(restored.cards, filtered.recipes)

  data.user_excluded_groups = []
  const reset = await getDiscoverRecipes([1])
  assert.deepEqual(withoutHidden(restored.cards, 0, reset.hidden_ids, reset.alternative_ingredients).cards, first.recipes)
})

test("이미 본 카드에서 못 먹는 재료가 든 것을 빼고 보던 자리를 지킨다", () => {
  const { withoutHidden } = createLoader()("lib/discover-cards")
  const cards = [1, 2, 3, 4].map((recipe_id) => ({ recipe_id }))
  const left = (index, hidden) => {
    const result = withoutHidden(cards, index, hidden)
    return [result.cards.map((card) => card.recipe_id), result.index]
  }
  assert.deepEqual(left(2, []), [[1, 2, 3, 4], 2])
  assert.deepEqual(left(2, [9]), [[1, 2, 3, 4], 2])
  // 앞 카드가 빠지면 보던 카드(3)를 따라 당긴다
  assert.deepEqual(left(2, [1]), [[2, 3, 4], 1])
  // 보던 카드가 빠지면 다음 카드(4), 마지막 카드였으면 이어 받을 자리다
  assert.deepEqual(left(2, [3]), [[1, 2, 4], 2])
  assert.deepEqual(left(3, [4]), [[1, 2, 3], 3])
  // 이어 받을 자리에서 기다리던 중이어도 그 자리다
  assert.deepEqual(left(4, [1, 2]), [[3, 4], 2])
  assert.deepEqual(left(3, [1, 2, 3, 4]), [[], 0])
})

test("카드에는 양념을 뺀 재료 이름을 레시피에 적힌 순서로 한 번씩 쓴다", async () => {
  const { recipes: [card] } = await discover({ recipes: [{
    id: 1,
    items: [
      6, 4, 1, 3, 7, 1,
      { ingredient_id: null, recipe_name: " 더덕 " },
      { ingredient_id: null, raw_text: "곤드레 20g" },
      { ingredient_id: null, recipe_name: "맛술", is_unmatched_seasoning: true },
      { ingredient_id: 2, is_optional: true },
    ],
  }] })
  assert.deepEqual(card, {
    recipe_id: 1,
    title: "레시피1",
    image_url: "https://example.com/1.png",
    ingredients: ["두부", "달걀", "더덕", "곤드레 20g", "대파"],
  })
})

test("온보딩을 마쳤는지 알려 주고, 확인하지 못해도 레시피는 준다", async (t) => {
  const recipes = many(1)
  assert.equal((await discover({ recipes })).needs_onboarding, true)
  assert.equal((await discover({ recipes, onboardedAt: "2026-12-27T00:00:00Z" })).needs_onboarding, false)
  // 행이 없으면 온보딩 저장이 늘 실패하니 보내지 않는다
  assert.equal((await discover({ recipes, profiles: [] })).needs_onboarding, false)
  t.mock.method(console, "error", () => {})
  const failed = await discover({ recipes }, [], { errors: { profiles: { message: "장애" } } })
  assert.equal(failed.needs_onboarding, false)
  assert.deepEqual(ids(failed), [1])
})

// ---- API

function loadRoute(client) {
  return createLoader({ "@/lib/supabase/server": { createClient: async () => client } })("app/api/recipes/discover/route")
}
const post = (body) => new Request("http://localhost/api/recipes/discover", { method: "POST", body })

test("API는 본 번호를 빼고 준다", async () => {
  const response = await loadRoute(fakeClient(tables({ recipes: many(3) }))).POST(post(JSON.stringify({ seen_ids: [1, 3] })))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get("cache-control"), "private, no-store")
  assert.deepEqual(ids(await response.json()), [2])
})

test("API는 양식이 틀리면 400, 로그인하지 않았으면 401, 읽지 못하면 500이다", async (t) => {
  const { POST } = loadRoute(fakeClient(tables({ recipes: many(3) })))
  for (const body of ["", "null", "{}", '{"seen_ids":"1"}', '{"seen_ids":[0]}', '{"seen_ids":["1"]}', JSON.stringify({ seen_ids: Array(5001).fill(1) })]) {
    assert.equal((await POST(post(body))).status, 400, body.slice(0, 30))
  }
  const ok = '{"seen_ids":[]}'
  assert.equal((await loadRoute(fakeClient(tables({ recipes: [] }), { userId: null })).POST(post(ok))).status, 401)
  t.mock.method(console, "error", () => {})
  assert.equal((await loadRoute(fakeClient(tables({ recipes: [] }), { errors: { recipes: { message: "장애" } } })).POST(post(ok))).status, 500)
})
