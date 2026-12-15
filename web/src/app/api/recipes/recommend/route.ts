import { connection } from "next/server";
import { getRecipeRecommendations, RecommendationUnauthorizedError } from "@/lib/recipe-recommendation-data";

export async function GET() {
  await connection();
  try {
    return Response.json(await getRecipeRecommendations(), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof RecommendationUnauthorizedError) {
      return Response.json({ error: "로그인 필요" }, { status: 401 });
    }
    console.error("레시피 추천 실패", error);
    return Response.json({ error: "추천 조회 실패" }, { status: 500 });
  }
}
