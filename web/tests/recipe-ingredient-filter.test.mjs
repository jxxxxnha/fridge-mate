import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/lib");
function load(name) {
  const source = fs.readFileSync(path.join(src, `${name}.ts`), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function("module", "exports", "require", js)(mod, mod.exports, (specifier) => {
    if (!specifier.startsWith("./")) throw new Error(`unexpected import: ${specifier}`);
    return load(specifier.slice(2));
  });
  return mod.exports;
}

test("주소 함수가 중복과 잘못된 번호를 빼고 알림 출처를 붙인다", () => {
  const { recipesPath } = load("recipes-path");
  assert.equal(recipesPath({ ingredientIds: [12, 34, 12, -1, NaN], from: "notification" }),
    "/recipes?ingredients=12,34&from=notification");
  assert.equal(recipesPath(), "/recipes");
  assert.equal(recipesPath({ ingredientIds: [999, ...Array.from({ length: 10 }, (_, index) => index + 1)] }),
    "/recipes?ingredients=999,1,2,3,4,5,6,7,8,9,10");
});

test("알림 번호는 알림 출처와 함께만 붙이고, 만든 주소에도 덧붙일 수 있다", () => {
  const { recipesPath, withNotificationId } = load("recipes-path");
  const nid = "00000000-0000-4000-8000-000000000001";
  assert.equal(recipesPath({ ingredientIds: [1], from: "notification", notificationId: nid }),
    `/recipes?ingredients=1&from=notification&nid=${nid}`);
  assert.equal(recipesPath({ ingredientIds: [1], notificationId: nid }), "/recipes?ingredients=1");
  assert.equal(recipesPath({ from: "notification", notificationId: null }), "/recipes?from=notification");
  assert.equal(withNotificationId("/recipes?from=notification", nid), `/recipes?from=notification&nid=${nid}`);
  assert.equal(withNotificationId("/recipes", nid), `/recipes?nid=${nid}`);
});

test("재료 상세에서 연 목록은 출처를 붙이고 알림 번호는 붙이지 않는다", () => {
  const { recipesFromParam, recipesPath } = load("recipes-path");
  const nid = "00000000-0000-4000-8000-000000000001";
  assert.equal(recipesPath({ ingredientIds: [69], from: "ingredient" }), "/recipes?ingredients=69&from=ingredient");
  assert.equal(recipesPath({ ingredientIds: [69], from: "ingredient", notificationId: nid }),
    "/recipes?ingredients=69&from=ingredient");
  assert.equal(recipesFromParam("ingredient"), "ingredient");
  assert.equal(recipesFromParam("notification"), "notification");
  for (const from of [undefined, "", "sns", ["ingredient", "ingredient"]]) assert.equal(recipesFromParam(from), undefined);
});

test("추천 목록 주소에서 알림 번호는 알림에서 왔고 모양이 맞을 때만 읽는다", () => {
  const { notificationIdFromParams } = load("recipes-path");
  const nid = "00000000-0000-4000-8000-000000000001";
  assert.equal(notificationIdFromParams("notification", nid), nid);
  assert.equal(notificationIdFromParams(undefined, nid), null);
  assert.equal(notificationIdFromParams("notification", "not-a-uuid"), null);
  assert.equal(notificationIdFromParams("notification", [nid, nid]), null);
  assert.equal(notificationIdFromParams("notification", undefined), null);
});

test("SNS 필터 주소는 재료 뒤에 출처를 붙이고, 검색어가 있으면 쓰지 않는다", () => {
  const { recipesPath } = load("recipes-path");
  const nid = "00000000-0000-4000-8000-000000000001";
  assert.equal(recipesPath({ ingredientIds: [12, 34], source: "sns" }), "/recipes?ingredients=12,34&source=sns");
  assert.equal(recipesPath({ source: "sns" }), "/recipes?source=sns");
  // 로그인하고 돌아올 주소는 받은 조건을 모두 남긴다
  assert.equal(recipesPath({ ingredientIds: [12], source: "sns", from: "notification", notificationId: nid }),
    `/recipes?ingredients=12&source=sns&from=notification&nid=${nid}`);
  assert.equal(recipesPath({ query: "두부", source: "sns" }), `/recipes?q=${encodeURIComponent("두부")}`);
});

test("필터를 켜고 꺼도 재료와 두 묶음은 남고, 알림 출처와 번호는 빠진다", () => {
  const { recipesFilterPath } = load("recipes-path");
  assert.equal(recipesFilterPath({ ingredientIds: [12, 34], source: "sns" }), "/recipes?ingredients=12,34&source=sns");
  assert.equal(recipesFilterPath({ ingredientIds: [12, 34] }), "/recipes?ingredients=12,34");
  assert.equal(recipesFilterPath({ ingredientIds: [69], source: "sns", from: "ingredient" }),
    "/recipes?ingredients=69&source=sns&from=ingredient");
  assert.equal(recipesFilterPath({ ingredientIds: [69], from: "ingredient" }), "/recipes?ingredients=69&from=ingredient");
  assert.equal(recipesFilterPath({ ingredientIds: [69], source: "sns", from: "notification" }), "/recipes?ingredients=69&source=sns");
  assert.equal(recipesFilterPath({ from: "notification" }), "/recipes");
});

test("출처는 sns만 읽고 모르는 값은 무시한다", () => {
  const { parseRecipesSource } = load("recipe-ingredient-filter");
  // 화면은 값 하나나 배열로, 추천 API는 늘 배열로 받는다
  for (const source of ["sns", ["sns"], ["youtube", "sns"]]) assert.equal(parseRecipesSource(source), "sns");
  for (const source of [undefined, null, "", "SNS", "youtube", "sns,youtube", [], ["youtube"]]) assert.equal(parseRecipesSource(source), undefined);
});

test("주소 입력에서 숫자가 아닌 값과 중복을 버린다", () => {
  const { parseRecipeIngredientIds } = load("recipe-ingredient-filter");
  assert.deepEqual(parseRecipeIngredientIds(["12,abc,34,12,0,1.5", "35"]), [12, 34, 35]);
  assert.deepEqual(parseRecipeIngredientIds("999999999999999999999"), []);
});
