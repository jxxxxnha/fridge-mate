import { getDiscoverRecipes, RecommendationUnauthorizedError } from "@/lib/recipe-recommendation-data";

/** 레시피는 천 개 남짓이다. 이보다 많이 오면 화면이 보낸 값이 아니다 */
const MAX_SEEN_IDS = 5000;

function parseSeenIds(body: unknown): number[] | null {
  const ids = (body as { seen_ids?: unknown } | null)?.seen_ids;
  if (!Array.isArray(ids) || ids.length > MAX_SEEN_IDS) return null;
  return ids.every((id) => Number.isSafeInteger(id) && id > 0) ? ids : null;
}

// 레시피 넘겨 보기(/discover)가 다음 10개를 받는 곳 (설계 문서 6-5).
// 화면이 이미 가진 레시피의 번호를 보내야 해서, 읽기만 하지만 주소 길이에 막히지 않게 POST로 받는다
export async function POST(request: Request) {
  const seenIds = parseSeenIds(await request.json().catch(() => null));
  if (!seenIds) return Response.json({ error: "잘못된 요청" }, { status: 400 });
  try {
    return Response.json(await getDiscoverRecipes(seenIds), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof RecommendationUnauthorizedError) {
      return Response.json({ error: "로그인 필요" }, { status: 401 });
    }
    console.error("레시피 넘겨 보기: 조회 실패", error);
    return Response.json({ error: "레시피 조회 실패" }, { status: 500 });
  }
}
