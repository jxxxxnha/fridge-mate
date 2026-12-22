import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { createBenchmarkClient } from "../src/lib/supabase/benchmark-client.mjs";

// DATA-12 PR에서 개발용 DB에 적재한 공개 레시피를 사용한다. 사용자 행은 고정된 가짜 냉장고다.
// 실행: web에서 node scripts/benchmark-recommend-pr-data.mjs <Git 리비전> [기준 결과 JSON]
const [revision, baselinePath] = process.argv.slice(2);
if (!revision) throw new Error("Git 리비전을 지정한다 (예: develop 또는 HEAD)");
const webDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
process.loadEnvFile(resolve(webDir, ".env.local"));
const publicDb = createBenchmarkClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
);
const rowCounts = {};
for (const [table, expected] of [["recipes", 1156], ["recipe_ingredients", 13143]]) {
  const { count, error: countError } = await publicDb.from(table)
    .select("id", { count: "exact", head: true });
  if (countError || count === null) throw countError ?? new Error(`${table}: 행 수를 읽지 못했다`);
  rowCounts[table] = count;
  if (count !== expected) console.warn(`${table}: 기존 측정의 행 수 ${expected}, 현재 ${count}`);
}
const { data: dictionary, error } = await publicDb.from("ingredients")
  .select("id,is_basic_seasoning").order("id");
if (error || !dictionary) throw error ?? new Error("식재료 사전을 읽지 못했다");
const ingredientIds = dictionary.filter((item) => !item.is_basic_seasoning).map((item) => item.id);
const cache = new Map();
let currentInventory = [];

function userRows(data) {
  return {
    select() { return this; },
    eq() { return this; },
    then(resolve, reject) { return Promise.resolve({ data, error: null }).then(resolve, reject); },
  };
}

const client = {
  auth: { getUser: async () => ({ data: { user: { id: "benchmark-user" } }, error: null }) },
  from(table) {
    if (table === "inventory") return userRows(currentInventory);
    if (table === "user_ingredient_prefs") return userRows([]);
    return publicDb.from(table);
  },
};

function loadModule(relativePath) {
  if (cache.has(relativePath)) return cache.get(relativePath).exports;
  const source = execFileSync("git", ["show", `${revision}:web/src/${relativePath}.ts`], {
    cwd: resolve(webDir, ".."), encoding: "utf8",
  });
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  cache.set(relativePath, mod);
  new Function("module", "exports", "require", js)(mod, mod.exports, (specifier) => {
    if (specifier === "server-only") return {};
    if (specifier === "next/server") return { connection: async () => {} };
    if (specifier === "@supabase/supabase-js") return require(specifier);
    if (specifier === "@/lib/supabase/server") return { createClient: async () => client };
    if (specifier.startsWith("@/")) return loadModule(specifier.slice(2));
    throw new Error(`모르는 모듈: ${specifier}`);
  });
  return mod.exports;
}

const { GET } = loadModule("app/api/recipes/recommend/route");
const server = createServer(async (request, reply) => {
  try {
    const response = await GET(new Request(`http://localhost${request.url}`));
    reply.writeHead(response.status, { "Content-Type": "application/json" });
    reply.end(await response.text());
  } catch (cause) {
    console.error(cause);
    reply.writeHead(500).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${server.address().port}/api/recipes/recommend`;
const results = {};
try {
for (const [name, count] of [["small", 5], ["large", 50]]) {
  currentInventory = ingredientIds.slice(0, count).map((ingredient_id) => ({
    ingredient_id, quantity: 1, unit: "개", expires_at: null,
  }));
  await fetch(url); // 연결 준비 시간은 따로 뺀다.
  const times = [];
  let previous;
  for (let round = 0; round < 10; round++) {
    const started = performance.now();
    const response = await fetch(url);
    const body = await response.json();
    if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
    const serialized = JSON.stringify(body);
    if (previous && serialized !== previous) throw new Error(`${name}: 반복 중 결과가 바뀌었다`);
    previous = serialized;
    times.push(Math.round(performance.now() - started));
  }
  times.sort((a, b) => a - b);
  results[name] = {
    inventory_count: count, recipe_count: JSON.parse(previous).recipes.length,
    median_ms: (times[4] + times[5]) / 2, min_ms: times[0], max_ms: times[9],
    result_sha256: createHash("sha256").update(previous).digest("hex"),
  };
}
if (baselinePath) {
  const baseline = JSON.parse(await readFile(baselinePath, "utf8"));
  for (const name of ["small", "large"]) {
    if (baseline[name]?.result_sha256 !== results[name].result_sha256) {
      throw new Error(`${name}: 변경 전후 추천 결과가 다르다`);
    }
  }
}
console.log(JSON.stringify({ revision, row_counts: rowCounts, ...results }, null, 2));
} finally {
  server.close();
}
