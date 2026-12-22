import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 취소된 세션으로 로그인 화면에 오면 낡은 로그인 쿠키를 지운다 (FIX-2).
// 진짜 proxy.ts와 Supabase 라이브러리를 그대로 쓰고, 인증 서버만 가짜로 둔다 (globalThis.fetch를 바꾼다).
// 토큰은 개발용 DB처럼 ES256으로 서명한다. 그래야 getClaims()가 인증 서버에 묻지 않고 서명만 보고 로그인으로 본다.

const { NextRequest } = createRequire(import.meta.url)("next/server");
const { proxy } = createLoader()("proxy");

const SUPABASE_URL = "https://test.supabase.co";
// @supabase/ssr이 주소의 첫 이름으로 쿠키 이름을 정한다
const COOKIE_NAME = "sb-test-auth-token";
const KID = "test-key";
const USER_ID = "00000000-0000-4000-8000-000000000001";

process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE_URL;
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "test-publishable-key";

const keyPair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
  "sign",
  "verify",
]);
const publicJwk = { ...(await crypto.subtle.exportKey("jwk", keyPair.publicKey)), kid: KID, alg: "ES256", use: "sig" };

const base64url = (value) => Buffer.from(value).toString("base64url");

async function signToken(exp) {
  const header = base64url(JSON.stringify({ alg: "ES256", kid: KID, typ: "JWT" }));
  const payload = base64url(
    JSON.stringify({
      sub: USER_ID,
      session_id: "00000000-0000-4000-8000-0000000000aa",
      role: "authenticated",
      aud: "authenticated",
      iat: exp - 3600,
      exp,
      app_metadata: {},
    }),
  );
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    keyPair.privateKey,
    new TextEncoder().encode(`${header}.${payload}`),
  );
  return `${header}.${payload}.${base64url(new Uint8Array(signature))}`;
}

/** 로그인해 둔 브라우저가 들고 있는 쿠키. expired면 토큰이 이미 만료됐다 */
async function sessionCookie({ expired = false } = {}) {
  const exp = Math.floor(Date.now() / 1000) + (expired ? -60 : 3600);
  const session = {
    access_token: await signToken(exp),
    refresh_token: "refresh-token",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: exp,
    user: { id: USER_ID, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-12-01T00:00:00Z" },
  };
  return `base64-${base64url(JSON.stringify(session))}`;
}

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "x-supabase-api-version": "2024-01-01" },
  });

/** 가짜 인증 서버. user는 /user가 돌려줄 답이다. 부른 주소를 calls에 모은다 */
function fakeAuthServer(t, { user, refresh, logout }) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const method = (init.method ?? "GET").toUpperCase();
    calls.push(`${method} ${url.pathname}${url.search}`);
    if (url.pathname === "/auth/v1/.well-known/jwks.json") return json(200, { keys: [publicJwk] });
    if (url.pathname === "/auth/v1/user") return user();
    if (url.pathname === "/auth/v1/token") return refresh();
    if (url.pathname === "/auth/v1/logout") return logout();
    throw new Error(`가짜 인증 서버에 없는 주소: ${method} ${url}`);
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  return calls;
}

const notCalled = () => {
  throw new Error("부르지 않아야 하는 주소");
};

async function openLogin(cookie, path = "/login?next=/recipes/3") {
  const request = new NextRequest(new URL(path, "http://localhost:3000"), {
    headers: { cookie: `${COOKIE_NAME}=${cookie}` },
  });
  return proxy(request);
}

/** 응답이 로그인 쿠키를 지우는지 (빈 값, maxAge 0) */
function clearsLoginCookie(response) {
  const cookie = response.cookies.get(COOKIE_NAME);
  return cookie?.value === "" && cookie?.maxAge === 0;
}

/** 로그인 화면을 그대로 보여 주는지 (다른 곳으로 보내지 않는지) */
const showsLoginPage = (response) => response.headers.get("x-middleware-next") === "1";

test("다른 기기에서 로그아웃한 세션이면 로그인 화면을 보여 주고 쿠키를 지운다", async (t) => {
  fakeAuthServer(t, {
    user: () => json(403, { code: "session_not_found", message: "Session from session_id claim in JWT does not exist" }),
    refresh: notCalled,
    logout: notCalled,
  });
  const response = await openLogin(await sessionCookie());
  assert.ok(showsLoginPage(response));
  assert.ok(clearsLoginCookie(response));
});

test("탈퇴해 계정이 지워졌으면 로그인 화면을 보여 주고 쿠키를 지운다", async (t) => {
  const calls = fakeAuthServer(t, {
    user: () => json(403, { code: "user_not_found", message: "User from sub claim in JWT does not exist" }),
    refresh: notCalled,
    logout: () => json(403, { code: "user_not_found", message: "User from sub claim in JWT does not exist" }),
  });
  const response = await openLogin(await sessionCookie());
  assert.ok(showsLoginPage(response));
  assert.ok(clearsLoginCookie(response));
  // 다른 기기의 세션은 계정과 함께 지워졌으니 이 브라우저만 로그아웃한다
  assert.ok(calls.includes("POST /auth/v1/logout?scope=local"));
});

test("토큰이 만료됐고 새 토큰도 거절되면 쿠키를 지운다", async (t) => {
  // auth-js가 새 토큰을 거절당하면 스스로 남기는 오류 기록이다. 시험 출력에 섞이지 않게 가린다
  t.mock.method(console, "error", () => {});
  fakeAuthServer(t, {
    user: notCalled,
    refresh: () => json(400, { code: "refresh_token_not_found", message: "Invalid Refresh Token: Refresh Token Not Found" }),
    logout: notCalled,
  });
  const response = await openLogin(await sessionCookie({ expired: true }));
  assert.ok(showsLoginPage(response));
  assert.ok(clearsLoginCookie(response));
});

test("세션이 살아 있으면 쿠키를 그대로 두고 원래 가려던 화면으로 보낸다", async (t) => {
  fakeAuthServer(t, {
    user: () => json(200, { id: USER_ID, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-12-01T00:00:00Z" }),
    refresh: notCalled,
    logout: notCalled,
  });
  const response = await openLogin(await sessionCookie());
  assert.equal(response.status, 307);
  assert.equal(new URL(response.headers.get("location")).pathname, "/recipes/3");
  assert.equal(response.cookies.get(COOKIE_NAME), undefined);
});

test("인증 서버가 응답하지 않으면 로그인 화면을 보여 주고 쿠키는 지우지 않는다", async (t) => {
  const calls = fakeAuthServer(t, {
    user: () => {
      throw new TypeError("fetch failed");
    },
    refresh: notCalled,
    logout: notCalled,
  });
  const response = await openLogin(await sessionCookie());
  assert.ok(showsLoginPage(response));
  assert.equal(response.cookies.get(COOKIE_NAME), undefined);
  assert.ok(!calls.some((call) => call.startsWith("POST /auth/v1/logout")));
});

test("인증 서버가 5xx 오류를 내도 쿠키는 지우지 않는다", async (t) => {
  fakeAuthServer(t, {
    user: () => json(503, { message: "Service Unavailable" }),
    refresh: notCalled,
    logout: notCalled,
  });
  const response = await openLogin(await sessionCookie());
  assert.ok(showsLoginPage(response));
  assert.equal(response.cookies.get(COOKIE_NAME), undefined);
});
