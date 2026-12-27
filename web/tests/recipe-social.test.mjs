import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

const { originalVideoUrl, toRecipeSns, toRecipeSnsDetail } = createLoader()("lib/recipe-social");
const ID = "NdR28feqF8U";

test("플랫폼의 정해진 https 주소이고 원본 ID가 같으면 링크를 돌려준다", () => {
  const cases = [
    ["YouTube", `https://www.youtube.com/watch?v=${ID}`, `https://www.youtube.com/watch?v=${ID}`],
    // 영상을 여는 데 필요 없는 값은 뺀다
    ["YouTube", `https://m.youtube.com/watch?v=${ID}&t=3s&si=abc#x`, `https://m.youtube.com/watch?v=${ID}`],
    ["YouTube", `https://www.youtube.com/shorts/${ID}?feature=share`, `https://www.youtube.com/shorts/${ID}`],
    ["YouTube", `https://youtu.be/${ID}`, `https://youtu.be/${ID}`],
    ["Instagram", `https://www.instagram.com/reel/${ID}/?igsh=abc`, `https://www.instagram.com/reel/${ID}/`],
    ["Instagram", `https://www.instagram.com/p/${ID}/`, `https://www.instagram.com/p/${ID}/`],
  ];
  for (const [platform, url, expected] of cases) assert.equal(originalVideoUrl(platform, ID, url), expected, url);
});

test("주소가 없거나 플랫폼, https, 원본 ID 중 하나라도 맞지 않으면 링크를 숨긴다", () => {
  const youtube = [
    null, "", "영상 주소", `javascript:alert(1)//www.youtube.com/watch?v=${ID}`,
    `http://www.youtube.com/watch?v=${ID}`,
    `https://www.youtube.com.example.com/watch?v=${ID}`,
    `https://example.com/watch?v=${ID}`,
    `https://www.youtube.com@example.com/watch?v=${ID}`,
    `https://user:pw@www.youtube.com/watch?v=${ID}`,
    `https://www.youtube.com:8443/watch?v=${ID}`,
    `https://www.instagram.com/reel/${ID}/`,
    "https://www.youtube.com/watch?v=EPV94ewozd8",
    `https://www.youtube.com/watch?v=${ID.toLowerCase()}`,
    "https://www.youtube.com/watch",
    `https://www.youtube.com/redirect?q=https://example.com&v=${ID}`,
    `https://www.youtube.com/shorts/${ID}/x`,
    `https://youtu.be/watch?v=${ID}`,
  ];
  for (const url of youtube) assert.equal(originalVideoUrl("YouTube", ID, url), null, String(url));
  assert.equal(originalVideoUrl("YouTube", null, `https://www.youtube.com/watch?v=${ID}`), null);
  for (const url of [`https://www.youtube.com/watch?v=${ID}`, `https://www.instagram.com/someone/${ID}/`, "https://www.instagram.com/reel/other/"]) {
    assert.equal(originalVideoUrl("Instagram", ID, url), null, url);
  }
});

test("SNS 정보가 있고 아는 플랫폼일 때만 출처를 붙인다", () => {
  assert.deepEqual(toRecipeSns("YouTube", { channel_name: "채널", is_trending: false }), { platform: "YouTube", channel_name: "채널", is_trending: false });
  assert.deepEqual(toRecipeSns("Instagram", { channel_name: "@bap", is_trending: true }), { platform: "Instagram", channel_name: "@bap", is_trending: true });
  assert.equal(toRecipeSns("식품안전나라", null), null);
  assert.equal(toRecipeSns("YouTube", null), null);
  assert.equal(toRecipeSns("TikTok", { channel_name: "채널", is_trending: true }), null);
  assert.equal(toRecipeSns(null, { channel_name: "채널", is_trending: true }), null);
});

test("영상을 끄면 링크만 숨기고 채널명은 남긴다", () => {
  const recipe = { source: "YouTube", source_id: ID };
  const social = { video_url: `https://www.youtube.com/watch?v=${ID}`, channel_name: "채널", is_video_active: true };
  assert.deepEqual(toRecipeSnsDetail(recipe, social), { platform: "YouTube", channelName: "채널", videoUrl: social.video_url });
  assert.deepEqual(toRecipeSnsDetail(recipe, { ...social, is_video_active: false }), { platform: "YouTube", channelName: "채널", videoUrl: null });
  assert.equal(toRecipeSnsDetail({ source: "식품안전나라", source_id: "28" }, null), null);
});

test("상세에는 채널명과 확인한 영상 링크만 싣고, 영상을 꺼도 조리 순서는 그대로다", async () => {
  const recipe = {
    title: "전자레인지 두부칩", image_url: null, servings: null, steps: ["썬다", "가열한다"], source: "YouTube", source_id: ID,
  };
  const social = { video_url: `https://www.youtube.com/watch?v=${ID}`, channel_name: "채널", is_video_active: true };
  const detailOf = (row) => {
    const from = (table) => {
      const result = { data: table === "recipes" ? row : [], error: null };
      const query = {
        // !inner로 붙이면 실제 DB처럼 SNS 정보가 없는 레시피를 찾지 못한다
        select: (columns) => { if (table === "recipes" && columns.includes("!inner") && !row.social) result.data = null; return query; },
        eq: () => query, order: () => query,
        maybeSingle: async () => result,
        then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
      };
      return query;
    };
    const client = { auth: { getUser: async () => ({ data: { user: { id: "a" } } }) }, from };
    return createLoader({ "@/lib/supabase/server": { createClient: async () => client } })("lib/recipe-detail-data").getRecipeDetail(1);
  };

  const on = await detailOf({ ...recipe, social });
  assert.deepEqual(on.sns, { platform: "YouTube", channelName: "채널", videoUrl: social.video_url });
  assert.deepEqual(on.steps, recipe.steps);
  const off = await detailOf({ ...recipe, social: { ...social, is_video_active: false } });
  assert.deepEqual(off, { ...on, sns: { ...on.sns, videoUrl: null } });
  assert.equal((await detailOf({ ...recipe, source: "식품안전나라", source_id: "28", social: null })).sns, null);
});
