import { Suspense } from "react";
import Link from "next/link";
import { redirect, unstable_rethrow } from "next/navigation";
import { connection } from "next/server";
import { cn } from "cn";
import { RetryButton } from "@/components/retry-button";
import { buttonVariants } from "@/components/ui/button";
import { parseRecipeIngredientIds } from "@/lib/recipe-ingredient-filter";
import {
  getRecipeRecommendations,
  RecommendationUnauthorizedError,
  searchRecipes,
  type DisplayRecipe,
  type DisplayRecommendationResult,
} from "@/lib/recipe-recommendation-data";
import { recipeSearchQuery } from "@/lib/recipe-search";
import { notificationIdFromParams, recipesFromParam, recipesPath } from "@/lib/recipes-path";
import { NotificationClickLog } from "./notification-click-log";
import { RecipeCard, RecipeCardSkeleton } from "./recipe-card";
import { RecipeGroup } from "./recipe-group";
import { RecipeSearch, RecipeSearchFallback } from "./recipe-search";

// 양파처럼 흔한 재료는 레시피 500개쯤에 들어간다. 재료가 더 필요한 레시피와 검색 결과는 이만큼씩 나눠 보여 준다
const GROUP_PAGE_SIZE = 20;

// 추천 목록 (RECIPE-3, 시안 03). 내 냉장고 재료로 만들 수 있는 레시피를 추천 순서대로 보여 준다.
// 추천 계산(RECIPE-2)을 같은 서버 안에서 바로 부른다. /api/recipes/recommend와 같은 결과다.
// 재료 상세에서 열면(from=ingredient) 재료가 더 필요한 레시피도 같이 받는다. 이 묶음은 API에 없다 (설계 문서 6-5).
// 검색어(q)가 있으면 추천 대신 검색 결과를 보여 준다. 이때 ingredients와 from은 쓰지 않는다.
// 재료를 바꾸고 돌아왔을 때 바로 반영되도록 캐시하지 않고 요청마다 계산한다.
type RecipesSearchParams = Promise<{
  q?: string | string[];
  ingredients?: string | string[];
  from?: string | string[];
  nid?: string | string[];
}>;

// 탭 바(tab-bar.tsx)가 맨 아래에 비워 두는 공간까지 배경이 이어지게 그 높이만큼 아래로 늘린다.
// 그 공간의 높이를 바꾸면 여기도 같이 바꾼다 (등록 버튼이 없는 탭이라 4rem)
export default function RecipesPage({ searchParams }: { searchParams: RecipesSearchParams }) {
  return (
    <div className="-mb-[calc(4rem+env(safe-area-inset-bottom))] flex flex-1 flex-col bg-screen pb-[calc(4rem+env(safe-area-inset-bottom))] text-ink">
      <header className="flex h-15 items-center px-5">
        <h1 className="text-[22px] font-extrabold">레시피</h1>
      </header>
      <Suspense fallback={<RecipeSearchFallback />}>
        <RecipeSearch />
      </Suspense>
      {/* 로그인 쿠키로 DB를 읽어서 Suspense로 감싼다 (Cache Components). 제목은 먼저 뜬다 */}
      <Suspense fallback={<RecipeListSkeleton />}>
        <Recipes searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Recipes({ searchParams }: { searchParams: RecipesSearchParams }) {
  // 추천 계산이 오늘 날짜(임박 판단)를 읽는다. 미리 그려 두지 말고 요청이 올 때 계산하게 한다
  // (/api/recipes/recommend와 같은 처리)
  await connection();
  const params = await searchParams;
  const query = recipeSearchQuery(params.q);
  if (query) return <SearchResults query={query} />;
  const ingredientIds = parseRecipeIngredientIds(params.ingredients);
  const from = recipesFromParam(params.from);
  // 알림 한 통의 번호 (발송 서버가 붙인다). 모양이 틀리면 번호 없이 기록한다
  const notificationId = notificationIdFromParams(params.from, params.nid);
  const clickLog = from === "notification" && <NotificationClickLog notificationId={notificationId} />;
  let result: DisplayRecommendationResult;
  try {
    result = await getRecipeRecommendations({ ingredientIds, includeNeedsMore: from === "ingredient" });
  } catch (error) {
    // Next.js가 렌더링 중에 던지는 내부 신호는 잡지 않고 그대로 넘긴다
    unstable_rethrow(error);
    // 로그인하지 않은 사용자는 proxy가 먼저 로그인 화면으로 보낸다 (AUTH-2).
    // 여기 오는 것은 세션이 취소됐는데 토큰이 남은 경우다. 로그인하면 이 화면으로 돌아온다
    if (error instanceof RecommendationUnauthorizedError) {
      redirect(`/login?${new URLSearchParams({ next: recipesPath({ ingredientIds, from, notificationId }) })}`);
    }
    console.error("레시피 추천 목록: 추천 조회 실패", error);
    return (
      <>
        {clickLog}
        <LoadFailed />
      </>
    );
  }

  const filter = result.filtered_ingredients;
  const filterHeader = result.has_inventory && filter && (
    <div className="flex items-center justify-between gap-2 pr-2 pl-5">
      <p className="min-w-0 text-[15px] font-semibold break-words break-keep">{filter.map((item) => item.name).join(", ")}</p>
      <Link
        href={recipesPath()}
        className="flex h-11 shrink-0 items-center rounded-sm px-3 text-[15px] font-semibold text-ink-sub active:bg-ink/5"
      >
        지우기
      </Link>
    </div>
  );

  // 추천이 없을 때는 냉장고가 비었는지에 따라 문구만 다르다.
  // 레시피 탭에는 오른쪽 아래 등록 버튼이 없어서 [재료 등록]이 이 화면의 주 버튼이다.
  // 높이는 내 냉장고의 빈 화면(fridge-list.tsx)과 같게 둔다
  const needsMore = result.has_inventory ? (result.needs_more_recipes ?? []) : [];
  if (result.recipes.length === 0 && needsMore.length === 0) {
    return (
      <>
        {clickLog}
        {filterHeader}
        <div className="flex flex-col items-center gap-4 px-5 py-16">
          <p role="status" className="text-ink-sub">
            {result.has_inventory ? "맞는 레시피 없음" : "등록된 재료 없음"}
          </p>
          <Link
            href={result.has_inventory && filter ? recipesPath() : "/add"}
            className={cn(buttonVariants({ variant: "main", size: "cta" }), "h-11")}
          >
            {result.has_inventory && filter ? "전체 추천" : "재료 등록"}
          </Link>
        </div>
      </>
    );
  }

  const entry = from ?? "recommend";
  // 재료 상세에서 열었을 때만 두 묶음으로 나눈다. 레시피가 없는 묶음은 제목도 두지 않는다
  if (result.needs_more_recipes) {
    return (
      <>
        {filterHeader}
        {result.recipes.length > 0 && <RecipeGroup title="추천 레시피" recipes={result.recipes} entry={entry} />}
        {needsMore.length > 0 && (
          <RecipeGroup
            title="재료가 더 필요한 레시피"
            recipes={needsMore}
            entry={entry}
            pageSize={GROUP_PAGE_SIZE}
          />
        )}
      </>
    );
  }

  // 서버가 추천 순서대로 주므로 그대로 그린다
  return (
    <>
      {clickLog}
      {filterHeader}
      <ul className="flex flex-col gap-2.5 px-5 pt-1 pb-5">
        {result.recipes.map((recipe) => (
          <li key={recipe.recipe_id}>
            <RecipeCard recipe={recipe} entry={entry} />
          </li>
        ))}
      </ul>
    </>
  );
}

// 레시피 검색 결과 (#301). 냉장고가 비었거나 재료가 부족해도 나온다
async function SearchResults({ query }: { query: string }) {
  let recipes: DisplayRecipe[];
  try {
    recipes = await searchRecipes(query);
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof RecommendationUnauthorizedError) {
      redirect(`/login?${new URLSearchParams({ next: recipesPath({ query }) })}`);
    }
    // 검색어는 기록에 남기지 않는다
    console.error("레시피 검색: 조회 실패", error);
    return <LoadFailed />;
  }

  if (recipes.length === 0) {
    return (
      <div className="flex flex-col items-center gap-4 px-5 py-16">
        <p role="status" className="text-ink-sub">맞는 레시피 없음</p>
        <Link href={recipesPath()} className={cn(buttonVariants({ variant: "main", size: "cta" }), "h-11")}>
          검색어 지우기
        </Link>
      </div>
    );
  }
  // 검색어가 바뀌면 새로 그려서, 앞 검색에서 [더 보기]로 연 개수를 이어받지 않게 한다
  return <RecipeGroup key={query} title="검색 결과" recipes={recipes} entry="search" pageSize={GROUP_PAGE_SIZE} />;
}

function LoadFailed() {
  return (
    <div className="flex items-center justify-between gap-3 px-5">
      <p role="status">불러오지 못함</p>
      <RetryButton />
    </div>
  );
}

// 불러오는 동안 카드 자리에 같은 크기의 빈 칸을 둔다. 다 불러와도 화면이 덜컹이지 않는다
function RecipeListSkeleton() {
  return (
    <div role="status" className="flex flex-col gap-2.5 px-5 pt-1 pb-5">
      <span className="sr-only">불러오는 중</span>
      {[0, 1, 2, 3].map((index) => (
        <RecipeCardSkeleton key={index} />
      ))}
    </div>
  );
}
