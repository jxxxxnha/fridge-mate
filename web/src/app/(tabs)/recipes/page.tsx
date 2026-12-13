import Link from "next/link";
import { Suspense } from "react";
import { io } from "next/cache";
import { redirect } from "next/navigation";
import { getRecipeRecommendations, RecommendationUnauthorizedError } from "@/lib/recipe-recommendation-data";

export default function RecipesPage() {
  return <div className="px-5 py-6">
    <h1 className="mb-5 text-2xl font-bold">레시피</h1>
    <Suspense fallback={<p className="text-base text-muted-foreground">불러오는 중</p>}>
      <RecommendationList />
    </Suspense>
  </div>;
}

async function RecommendationList() {
  await io();
  let result;
  try {
    result = await getRecipeRecommendations();
  } catch (error) {
    if (error instanceof RecommendationUnauthorizedError) redirect("/login?next=%2Frecipes");
    throw error;
  }
  if (!result.has_inventory) return <p className="text-base text-muted-foreground">등록된 재료 없음</p>;
  if (!result.recipes.length) return <p className="text-base text-muted-foreground">추천 레시피 없음</p>;

  return <ul className="divide-y divide-border border-y border-border">
    {result.recipes.map((recipe) => <li key={recipe.recipe_id}>
      <Link href={`/recipes/${recipe.recipe_id}`} className="block min-h-14 py-4 active:bg-muted">
        <span className="block break-words text-base font-semibold">{recipe.title}</span>
        <span className="block break-words text-sm text-muted-foreground">{recipe.reason}</span>
      </Link>
    </li>)}
  </ul>;
}
