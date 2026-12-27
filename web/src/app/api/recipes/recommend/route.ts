import { connection } from "next/server";
import { getRecipeRecommendations, RecommendationUnauthorizedError } from "@/lib/recipe-recommendation-data";
import { parseRecipeIngredientIds, parseRecipesSource } from "@/lib/recipe-ingredient-filter";

export async function GET(request: Request) {
  await connection();
  try {
    const { searchParams } = new URL(request.url);
    const ingredientIds = parseRecipeIngredientIds(searchParams.getAll("ingredients"));
    const source = parseRecipesSource(searchParams.getAll("source"));
    return Response.json(await getRecipeRecommendations({ ingredientIds, source }), {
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
