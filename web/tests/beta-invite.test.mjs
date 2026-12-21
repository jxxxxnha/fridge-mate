import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

// 베타 초대 코드로 막는 규칙 (BETA-6)
const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src");

function loadModule(relativePath) {
  const source = fs.readFileSync(path.join(srcDir, `${relativePath}.ts`), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  new Function("module", "exports", "require", js)(mod, mod.exports, (specifier) => {
    if (specifier.startsWith("@/")) return loadModule(specifier.slice(2));
    throw new Error(`읽지 못하는 경로: ${specifier}`);
  });
  return mod.exports;
}

const { inviteGate, isInviteRequired, hasInviteClaim, invitePath } = loadModule("lib/beta-invite");
const { safeNextPath } = loadModule("lib/safe-next-path");

const uninvited = (pathname, method = "GET") => inviteGate({ pathname, method, invited: false, required: true });

test("환경 변수가 false일 때만 끈다. 비었거나 다른 값이면 켠다", () => {
  assert.equal(isInviteRequired("false"), false);
  assert.equal(isInviteRequired(" FALSE "), false);
  assert.equal(isInviteRequired(undefined), true);
  assert.equal(isInviteRequired(""), true);
  assert.equal(isInviteRequired("true"), true);
  assert.equal(isInviteRequired("0"), true);
});

test("토큰의 app_metadata.beta_invited가 true일 때만 초대된 것으로 본다", () => {
  assert.equal(hasInviteClaim({ app_metadata: { beta_invited: true } }), true);
  assert.equal(hasInviteClaim({ app_metadata: { beta_invited: "true" } }), false);
  assert.equal(hasInviteClaim({ app_metadata: {} }), false);
  // 사용자가 고칠 수 있는 user_metadata에 넣은 값은 보지 않는다
  assert.equal(hasInviteClaim({ user_metadata: { beta_invited: true } }), false);
  assert.equal(hasInviteClaim(null), false);
});

test("초대되지 않은 사람의 화면 요청은 코드 입력 화면으로, API는 403으로", () => {
  assert.equal(uninvited("/fridge"), "redirect");
  assert.equal(uninvited("/onboarding"), "redirect");
  assert.equal(uninvited("/recipes/12"), "redirect");
  assert.equal(uninvited("/api/recognitions/analyze", "POST"), "forbidden");
  assert.equal(uninvited("/api/recipes/recommend"), "forbidden");
});

test("코드 입력·로그인·탈퇴·처리방침 화면은 초대되지 않아도 들어온다", () => {
  assert.equal(uninvited("/invite"), "pass");
  assert.equal(uninvited("/privacy"), "pass");
  assert.equal(uninvited("/login"), "pass");
  assert.equal(uninvited("/auth/callback"), "pass");
  assert.equal(uninvited("/my/withdraw"), "pass");
  // 이름만 비슷한 주소는 막는다
  assert.equal(uninvited("/inviter"), "redirect");
  assert.equal(uninvited("/my"), "redirect");
});

test("Server Action(화면 주소로 오는 POST)은 통과시킨다", () => {
  assert.equal(uninvited("/invite", "POST"), "pass");
  assert.equal(uninvited("/fridge", "POST"), "pass");
});

test("초대됐거나 코드를 받지 않는 환경이면 모두 통과", () => {
  assert.equal(inviteGate({ pathname: "/api/recipes/recommend", method: "GET", invited: true, required: true }), "pass");
  assert.equal(inviteGate({ pathname: "/fridge", method: "GET", invited: false, required: false }), "pass");
});

test("코드 입력 화면 주소는 돌아갈 곳을 ?next=로 붙이고, 홈(첫 화면)이면 붙이지 않는다", () => {
  assert.equal(invitePath("/home"), "/invite");
  assert.equal(invitePath("/fridge"), "/invite?next=%2Ffridge");
  assert.equal(invitePath("/recipes/12"), "/invite?next=%2Frecipes%2F12");
});

test("코드 입력 화면은 돌아갈 곳으로 받지 않는다 (같은 화면 반복)", () => {
  assert.equal(safeNextPath("/invite"), "/home");
  assert.equal(safeNextPath("/invite?next=/x"), "/home");
});
