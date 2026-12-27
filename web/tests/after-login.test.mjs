import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 로그인하거나 초대 코드를 넣은 뒤 가는 곳. 온보딩을 마치지 않았어도 온보딩으로 보내지 않는다

function supabase({ profile, profileError = null, invited = true }) {
  return {
    createClient: async () => ({
      auth: {
        exchangeCodeForSession: async () => ({
          data: { user: { id: "A", app_metadata: { beta_invited: invited } } },
          error: null,
        }),
        getUser: async () => ({ data: { user: { id: "A" } } }),
        refreshSession: async () => ({ error: null }),
      },
      rpc: async () => ({ data: { status: "joined" }, error: null }),
      from: () => ({
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: profile, error: profileError }) }) }),
      }),
    }),
  };
}

async function quietly(run) {
  const original = console.error;
  console.error = () => {};
  try {
    return await run();
  } finally {
    console.error = original;
  }
}

/** 로그인 콜백이 보내는 주소 */
async function afterLogin(next, state) {
  const { GET } = createLoader({
    "next/server": { NextResponse: { redirect: (url) => url } },
    "@/lib/supabase/server": supabase(state),
  })("app/auth/callback/route");
  const query = new URLSearchParams({ code: "c", ...(next && { next }) });
  const url = await quietly(() => GET({ nextUrl: new URL(`https://app.test/auth/callback?${query}`) }));
  assert.equal(url.origin, "https://app.test");
  return `${url.pathname}${url.search}`;
}

/** 초대 코드를 넣은 뒤 보내는 주소 */
async function afterInvite(next, state) {
  let sentTo = null;
  const { redeemInviteCode } = createLoader({
    "next/navigation": {
      RedirectType: { replace: "replace" },
      redirect: (to) => {
        sentTo = to;
        throw new Error("NEXT_REDIRECT");
      },
    },
    "@/lib/supabase/server": supabase(state),
  })("app/(no-tabs)/invite/actions");
  await quietly(() => assert.rejects(redeemInviteCode("CODE", next), /NEXT_REDIRECT/));
  return sentTo;
}

const NEW = { profile: { onboarded_at: null } };
const DONE = { profile: { onboarded_at: "2026-12-01T00:00:00Z" } };

for (const [name, go] of [["로그인", afterLogin], ["초대 코드", afterInvite]]) {
  test(`${name}: 온보딩을 마치지 않았으면 레시피 넘겨 보기로 간다`, async () => {
    assert.equal(await go(null, NEW), "/discover");
    assert.equal(await go("/home", NEW), "/discover");
  });

  test(`${name}: 공유받은 레시피처럼 가려던 화면이 있으면 온보딩 전이어도 바로 연다`, async () => {
    assert.equal(await go("/recipes/12", NEW), "/recipes/12");
  });

  test(`${name}: 온보딩을 마쳤으면 홈이나 가려던 화면으로 간다`, async () => {
    assert.equal(await go(null, DONE), "/home");
    assert.equal(await go("/recipes/12", DONE), "/recipes/12");
  });

  test(`${name}: 온보딩 여부를 읽지 못해도 막지 않는다. 홈이 다시 확인한다`, async () => {
    assert.equal(await go(null, { profile: null, profileError: { code: "500" } }), "/home");
  });

  test(`${name}: 바깥 주소로는 보내지 않는다`, async () => {
    assert.equal(await go("//example.com", NEW), "/discover");
  });
}

test("로그인: 초대 코드를 넣지 않았으면 코드 입력부터 하고, 가려던 화면을 이어 준다", async () => {
  assert.equal(await afterLogin("/recipes/12", { ...NEW, invited: false }), "/invite?next=%2Frecipes%2F12");
});
