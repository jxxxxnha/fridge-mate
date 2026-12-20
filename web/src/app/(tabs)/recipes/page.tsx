import { Suspense } from "react";
import Link from "next/link";
import { redirect, unstable_rethrow } from "next/navigation";
import { connection } from "next/server";
import { RetryButton } from "@/components/retry-button";
import { isUuid } from "@/lib/event-log";
import { parseRecipeIngredientIds } from "@/lib/recipe-ingredient-filter";
import {
  getRecipeRecommendations,
  RecommendationUnauthorizedError,
  type DisplayRecommendationResult,
} from "@/lib/recipe-recommendation-data";
import { recipesPath } from "@/lib/recipes-path";
import { NotificationClickLog } from "./notification-click-log";
import { RecipeCard } from "./recipe-card";

// 추천 목록 (RECIPE-3). 내 냉장고 재료로 만들 수 있는 레시피를 추천 순서대로 보여 준다.
// 추천 계산(RECIPE-2)을 같은 서버 안에서 바로 부른다. /api/recipes/recommend와 같은 결과다.
// 재료를 바꾸고 돌아왔을 때 바로 반영되도록 캐시하지 않고 요청마다 계산한다.
type RecipesSearchParams = Promise<{
  ingredients?: string | string[];
  from?: string | string[];
  nid?: string | string[];
}>;

export default function RecipesPage({ searchParams }: { searchParams: RecipesSearchParams }) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="flex h-14 items-center px-4">
        <h1 className="text-lg font-semibold">레시피</h1>
      </header>
      {/* 로그인 쿠키로 DB를 읽어서 Suspense로 감싼다 (Cache Components). 제목은 먼저 뜬다 */}
      <Suspense fallback={<RecipeListSkeleton />}>
        <Recommendations searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Recommendations({ searchParams }: { searchParams: RecipesSearchParams }) {
  // 추천 계산이 오늘 날짜(임박 판단)를 읽는다. 미리 그려 두지 말고 요청이 올 때 계산하게 한다
  // (/api/recipes/recommend와 같은 처리)
  await connection();
  const params = await searchParams;
  const ingredientIds = parseRecipeIngredientIds(params.ingredients);
  const fromNotification = params.from === "notification";
  // 알림 한 통의 번호 (발송 서버가 붙인다). 모양이 틀리면 번호 없이 기록한다
  const notificationId = fromNotification && isUuid(params.nid) ? params.nid : null;
  const clickLog = fromNotification && <NotificationClickLog notificationId={notificationId} />;
  let result: DisplayRecommendationResult;
  try {
    result = await getRecipeRecommendations({ ingredientIds });
  } catch (error) {
    // Next.js가 렌더링 중에 던지는 내부 신호는 잡지 않고 그대로 넘긴다
    unstable_rethrow(error);
    // 로그인하지 않은 사용자는 proxy가 먼저 로그인 화면으로 보낸다 (AUTH-2).
    // 여기 오는 것은 세션이 취소됐는데 토큰이 남은 경우다. 로그인하면 이 화면으로 돌아온다
    if (error instanceof RecommendationUnauthorizedError) {
      redirect(`/login?${new URLSearchParams({ next: recipesPath({ ingredientIds, from: fromNotification ? "notification" : undefined, notificationId }) })}`);
    }
    console.error("레시피 추천 목록: 추천 조회 실패", error);
    return (
      <>
        {clickLog}
        <div className="flex items-center justify-between gap-3 px-4">
          <p role="status">불러오지 못함</p>
          <RetryButton />
        </div>
      </>
    );
  }

  const filter = result.filtered_ingredients;
  const filterHeader = result.has_inventory && filter && (
    <div className="flex items-center justify-between gap-2 px-4 pt-4">
      <p className="min-w-0 break-keep text-base">{filter.map((item) => item.name).join(", ")}</p>
      <Link href={recipesPath()} className="flex h-11 shrink-0 items-center rounded-lg px-3 text-base text-primary active:bg-muted">
        지우기
      </Link>
    </div>
  );

  // 추천이 없을 때는 냉장고가 비었는지에 따라 문구만 다르다.
  // 레시피 탭에는 오른쪽 아래 등록 버튼이 없어서 [재료 등록]이 이 화면의 주 버튼이다.
  // 높이는 내 냉장고의 빈 화면(fridge-list.tsx)과 같게 둔다
  if (result.recipes.length === 0) {
    return (
      <>
        {clickLog}
        {filterHeader}
        <div className="flex flex-col items-center gap-4 px-4 py-16">
          <p role="status" className="text-muted-foreground">
            {result.has_inventory ? "맞는 레시피 없음" : "등록된 재료 없음"}
          </p>
          <Link
            href={result.has_inventory && filter ? recipesPath() : "/add"}
            className="flex h-11 items-center rounded-lg bg-primary px-4 text-base text-primary-foreground active:bg-primary/80"
          >
            {result.has_inventory && filter ? "전체 추천" : "재료 등록"}
          </Link>
        </div>
      </>
    );
  }

  // 서버가 추천 순서대로 주므로 그대로 그린다
  return (
    <>
      {clickLog}
      {filterHeader}
      <ul className="flex flex-col gap-2 p-4">
        {result.recipes.map((recipe) => (
          <li key={recipe.recipe_id}>
            <RecipeCard recipe={recipe} entry={fromNotification ? "notification" : "recommend"} />
          </li>
        ))}
      </ul>
    </>
  );
}

// 불러오는 동안 카드 자리에 같은 크기의 빈 칸을 둔다. 다 불러와도 화면이 덜컹이지 않는다
function RecipeListSkeleton() {
  return (
    <div role="status" className="flex flex-col gap-2 p-4">
      <span className="sr-only">불러오는 중</span>
      {[0, 1, 2, 3].map((index) => (
        <div key={index} aria-hidden className="flex gap-3 rounded-lg border border-border p-3">
          <div className="size-20 shrink-0 rounded-md bg-muted motion-safe:animate-pulse" />
          <div className="flex flex-1 flex-col gap-2 py-1">
            <div className="h-5 w-2/3 rounded-sm bg-muted motion-safe:animate-pulse" />
            <div className="h-4 w-full rounded-sm bg-muted motion-safe:animate-pulse" />
            <div className="h-4 w-1/3 rounded-sm bg-muted motion-safe:animate-pulse" />
          </div>
        </div>
      ))}
    </div>
  );
}
