// SNS 레시피의 출처와 원본 영상 링크 (#292). 추천 목록과 레시피 상세가 같이 쓴다.
// 플랫폼과 영상 ID는 recipes.source, source_id에, 나머지는 recipe_social_metadata에 있다 (설계 문서 6-3).

const SNS_PLATFORMS = ["YouTube", "Instagram"] as const;

export type SnsPlatform = (typeof SNS_PLATFORMS)[number];

/** 목록에 붙이는 출처 정보. SNS 레시피가 아니면 null이다 */
export type RecipeSns = { platform: SnsPlatform; is_trending: boolean };

/** 상세에 보여 주는 출처 정보. videoUrl이 null이면 링크를 두지 않는다 */
export type RecipeSnsDetail = { platform: SnsPlatform; channelName: string; videoUrl: string | null };

function snsPlatform(source: string | null): SnsPlatform | null {
  return SNS_PLATFORMS.find((platform) => platform === source) ?? null;
}

/** recipe_social_metadata에서 끈 레시피인지. 행이 없는 레시피(식약처)는 끄지 않은 것으로 본다 */
export function isSocialRecommendable(social: { is_recommendable: boolean } | null | undefined): boolean {
  return social?.is_recommendable !== false;
}

export function toRecipeSns(source: string | null, social: { is_trending: boolean } | null | undefined): RecipeSns | null {
  const platform = snsPlatform(source);
  return platform && social ? { platform, is_trending: social.is_trending } : null;
}

/** 추천 결과에서 인기 표시가 켜진 레시피만 순서대로 고른다. 추천 조건은 이미 통과한 것들이다 */
export function pickTrending<T extends { sns: RecipeSns | null }>(recipes: readonly T[]): T[] {
  return recipes.filter(({ sns }) => sns?.is_trending);
}

export function toRecipeSnsDetail(
  { source, source_id }: { source: string | null; source_id: string | null },
  social: { video_url: string; channel_name: string; is_video_active: boolean } | null | undefined,
): RecipeSnsDetail | null {
  const platform = snsPlatform(source);
  if (!platform || !social) return null;
  return {
    platform,
    channelName: social.channel_name,
    videoUrl: social.is_video_active ? originalVideoUrl(platform, source_id, social.video_url) : null,
  };
}

const HOSTS: Record<SnsPlatform, readonly string[]> = {
  YouTube: ["www.youtube.com", "youtube.com", "m.youtube.com", "youtu.be"],
  Instagram: ["www.instagram.com", "instagram.com"],
};

/** 주소에서 영상 ID를 꺼낸다. 영상 주소 모양이 아니면 null이다 */
function videoId(platform: SnsPlatform, url: URL): string | null {
  if (platform === "Instagram") return /^\/(?:p|reel|reels)\/([\w-]+)\/?$/.exec(url.pathname)?.[1] ?? null;
  if (url.hostname === "youtu.be") return /^\/([\w-]+)\/?$/.exec(url.pathname)?.[1] ?? null;
  if (url.pathname === "/watch") return url.searchParams.get("v");
  return /^\/shorts\/([\w-]+)\/?$/.exec(url.pathname)?.[1] ?? null;
}

/**
 * 원본 영상 주소를 확인하고, 영상을 여는 데 필요한 부분만 남겨 돌려준다. 하나라도 맞지 않으면 null이다.
 * - 그 플랫폼의 https 주소인지. 아이디나 포트가 붙은 주소는 받지 않는다
 * - 주소 속 영상 ID가 recipes.source_id와 같은지. 대소문자까지 같아야 한다
 */
export function originalVideoUrl(platform: SnsPlatform, sourceId: string | null, videoUrl: string | null): string | null {
  if (!sourceId || !videoUrl || !URL.canParse(videoUrl)) return null;
  const url = new URL(videoUrl);
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  if (!HOSTS[platform].includes(url.hostname) || videoId(platform, url) !== sourceId) return null;
  return `${url.origin}${url.pathname}${url.pathname === "/watch" ? `?v=${encodeURIComponent(sourceId)}` : ""}`;
}
