import { redirect, unstable_rethrow } from "next/navigation";
import { RetryButton } from "@/components/retry-button";
import { HOME_RECIPE_LIMIT } from "@/lib/home-dashboard";
import {
  getRecipeRecommendations,
  RecommendationUnauthorizedError,
  type DisplayRecommendationResult,
} from "@/lib/recipe-recommendation-data";
import { recipesPath } from "@/lib/recipes-path";
import { RecipeCard, RecipeCardSkeleton } from "../recipes/recipe-card";
import { SectionHeader, SectionLink } from "./section-header";

const TITLE = "오늘의 추천 레시피";

// 홈의 오늘의 추천 레시피 (HOME-1). 추천 목록(RECIPE-3)과 같은 추천 계산에서 앞의 3개를 보여 준다.
// 임박 재료가 있으면 그 재료로 거른 추천이고(RECIPE-8), [더 보기]는 같은 조건의 추천 목록으로 간다.
// 거를 재료에 지난 재료는 넣지 않는다 (home-dashboard.ts).
// 거른 추천이 하나도 없으면 칸을 비우지 않고 전체 추천을 보여 준다. 이때 [더 보기]도 전체 추천으로 간다.
// 추천 계산은 레시피 전체를 읽어서 임박 재료보다 늦게 끝난다. 홈 page.tsx가 이 칸만 따로 Suspense로 감싼다.
export async function RecommendedRecipes({ ingredientIds }: { ingredientIds: number[] }) {
  let filterIds = ingredientIds;
  let result: DisplayRecommendationResult;
  try {
    result = await getRecipeRecommendations({ ingredientIds: filterIds });
    if (filterIds.length > 0 && result.recipes.length === 0) {
      filterIds = [];
      result = await getRecipeRecommendations();
    }
  } catch (error) {
    // Next.js가 렌더링 중에 던지는 내부 신호는 잡지 않고 그대로 넘긴다
    unstable_rethrow(error);
    // 세션이 취소됐는데 토큰이 남은 경우다 (추천 목록과 같다). 로그인하면 홈으로 돌아온다
    if (error instanceof RecommendationUnauthorizedError) redirect("/login");
    console.error("홈: 추천 조회 실패", error);
    return (
      <section aria-labelledby="home-recipes" className="flex flex-col gap-2 px-4">
        <SectionHeader id="home-recipes" title={TITLE} />
        <div className="flex items-center justify-between gap-3">
          <p role="status">불러오지 못함</p>
          <RetryButton />
        </div>
      </section>
    );
  }

  // 서버가 추천 순서대로 주므로 앞에서 자른다
  const recipes = result.recipes.slice(0, HOME_RECIPE_LIMIT);
  return (
    <section aria-labelledby="home-recipes" className="flex flex-col gap-2 px-4">
      <SectionHeader
        id="home-recipes"
        title={TITLE}
        action={recipes.length > 0 && <SectionLink href={recipesPath({ ingredientIds: filterIds })}>더 보기</SectionLink>}
      />
      {recipes.length === 0 ? (
        <p role="status" className="text-muted-foreground">
          맞는 레시피 없음
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {recipes.map((recipe) => (
            <li key={recipe.recipe_id}>
              {/* 홈에서 누른 것도 추천 목록에서 누른 것으로 센다 (설계 문서 6-6 recipe_clicked의 recommend) */}
              <RecipeCard recipe={recipe} entry="recommend" />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// 추천을 계산하는 동안 보이는 모양. 제목은 먼저 보이고 카드 자리에 같은 크기의 빈 칸을 둔다
export function RecommendedRecipesSkeleton() {
  return (
    <section className="flex flex-col gap-2 px-4">
      <SectionHeader title={TITLE} />
      <div role="status" className="flex flex-col gap-2">
        <span className="sr-only">불러오는 중</span>
        {Array.from({ length: HOME_RECIPE_LIMIT }, (_, index) => (
          <RecipeCardSkeleton key={index} />
        ))}
      </div>
    </section>
  );
}
