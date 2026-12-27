import { Suspense } from "react";
import Link from "next/link";
import { redirect, unstable_rethrow } from "next/navigation";
import { connection } from "next/server";
import { cn } from "cn";
import type { RecipeEntry } from "@/lib/event-log";
import { GalleryVertical } from "lucide-react";
import { RetryButton } from "@/components/retry-button";
import { buttonVariants } from "@/components/ui/button";
import { parseRecipeIngredientIds, parseRecipesSource } from "@/lib/recipe-ingredient-filter";
import {
  getRecipeRecommendations,
  RecommendationUnauthorizedError,
  searchRecipes,
  type DisplayRecipe,
  type DisplayRecommendationResult,
} from "@/lib/recipe-recommendation-data";
import { splitByTier } from "@/lib/recipe-recommendation";
import { recipeSearchQuery } from "@/lib/recipe-search";
import { notificationIdFromParams, recipesFilterPath, recipesFromParam, recipesPath } from "@/lib/recipes-path";
import { NotificationClickLog } from "./notification-click-log";
import { RecipeCard, RecipeCardSkeleton } from "./recipe-card";
import { RecipeGroup } from "./recipe-group";
import { RecipeSearch, RecipeSearchFallback } from "./recipe-search";
import { SourceFilter } from "./source-filter";

// 양파처럼 흔한 재료는 레시피 500개쯤에 들어간다. 재료가 더 필요한 레시피와 검색 결과는 이만큼씩 나눠 보여 준다
const GROUP_PAGE_SIZE = 20;
// SNS 레시피만 볼 때 `재료가 조금 더 필요한 SNS 레시피`에서 처음에 보이는 수 (시안 03 SNS 레시피 없을 때)
const SNS_NEEDS_MORE_COUNT = 4;

// 추천 목록 (RECIPE-3, 시안 03). 내 냉장고 재료로 만들 수 있는 레시피를 추천 순서대로 보여 준다.
// 추천 계산(RECIPE-2)을 같은 서버 안에서 바로 부른다. /api/recipes/recommend와 같은 결과다.
// 재료 상세에서 열면(from=ingredient) 재료가 더 필요한 레시피도 같이 받는다. 이 묶음은 API에 없다 (설계 문서 6-5).
// 추천에는 SNS 레시피를 섞지 않고, SNS 필터(source=sns)를 켜면 SNS 레시피만 보여 준다. 추천 API와 같은 조건이다.
// SNS 레시피는 적어서 이때도 재료가 더 필요한 레시피를 같이 받아 아래에 보여 준다.
// 검색어(q)가 있으면 추천 대신 검색 결과를 보여 준다. 이때 ingredients, source, from은 쓰지 않는다.
// 재료를 바꾸고 돌아왔을 때 바로 반영되도록 캐시하지 않고 요청마다 계산한다.
type RecipesSearchParams = Promise<{
  q?: string | string[];
  ingredients?: string | string[];
  source?: string | string[];
  from?: string | string[];
  nid?: string | string[];
}>;

// 탭 바(tab-bar.tsx)가 맨 아래에 비워 두는 공간까지 배경이 이어지게 그 높이만큼 아래로 늘린다.
// 그 공간의 높이를 바꾸면 여기도 같이 바꾼다 (등록 버튼이 없는 탭이라 4rem)
export default function RecipesPage({ searchParams }: { searchParams: RecipesSearchParams }) {
  return (
    <div className="-mb-[calc(4rem+env(safe-area-inset-bottom))] flex flex-1 flex-col bg-screen pb-[calc(4rem+env(safe-area-inset-bottom))] text-ink">
      <header className="flex h-15 items-center justify-between px-5">
        <h1 className="text-[22px] font-extrabold">레시피</h1>
        <Link href="/discover" className={cn(buttonVariants({ variant: "sub", size: "cta" }), "h-11")}>
          <GalleryVertical aria-hidden className="size-5" />
          넘겨 보기
        </Link>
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
  const source = parseRecipesSource(params.source);
  const from = recipesFromParam(params.from);
  // 알림 한 통의 번호 (발송 서버가 붙인다). 모양이 틀리면 번호 없이 기록한다
  const notificationId = notificationIdFromParams(params.from, params.nid);
  const clickLog = from === "notification" && <NotificationClickLog notificationId={notificationId} />;
  let result: DisplayRecommendationResult;
  try {
    result = await getRecipeRecommendations({ ingredientIds, includeNeedsMore: from === "ingredient" || source === "sns", source });
  } catch (error) {
    // Next.js가 렌더링 중에 던지는 내부 신호는 잡지 않고 그대로 넘긴다
    unstable_rethrow(error);
    // 로그인하지 않은 사용자는 proxy가 먼저 로그인 화면으로 보낸다 (AUTH-2).
    // 여기 오는 것은 세션이 취소됐는데 토큰이 남은 경우다. 로그인하면 이 화면으로 돌아온다
    if (error instanceof RecommendationUnauthorizedError) {
      redirect(`/login?${new URLSearchParams({ next: recipesPath({ ingredientIds, source, from, notificationId }) })}`);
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
  const filterHeader = (result.has_inventory || source === "sns") && filter && (
    <div className="flex items-center justify-between gap-2 pr-2 pl-5">
      <p className="min-w-0 text-[15px] font-semibold break-words break-keep">{filter.map((item) => item.name).join(", ")}</p>
      <Link
        href={recipesPath({ source })}
        className="flex h-11 shrink-0 items-center rounded-sm px-3 text-[15px] font-semibold text-ink-sub active:bg-ink/5"
      >
        지우기
      </Link>
    </div>
  );

  const filterHref = (next?: typeof source) => recipesFilterPath({ ingredientIds, source: next, from });
  const sourceFilter = <SourceFilter current={source} allHref={filterHref()} snsHref={filterHref("sns")} />;

  const entry = from ?? "recommend";
  // 마지막 재료를 소진하고 돌아와도 SNS 목록과 필터 해제를 보여 준다.
  if (source === "sns") {
    return (
      <>
        {clickLog}
        {filterHeader}
        {sourceFilter}
        <SnsRecipes recipes={result.recipes} needsMore={result.needs_more_recipes ?? []} allHref={filterHref()} entry={entry} />
      </>
    );
  }

  // 추천이 없을 때는 냉장고가 비었는지에 따라 문구만 다르다.
  // 레시피 탭에는 오른쪽 아래 등록 버튼이 없어서 [재료 등록]이 이 화면의 주 버튼이다.
  // 높이는 내 냉장고의 빈 화면(fridge-list.tsx)과 같게 둔다
  const needsMore = result.has_inventory ? (result.needs_more_recipes ?? []) : [];
  if (result.recipes.length === 0 && needsMore.length === 0) {
    const action = result.has_inventory && filter
      ? { href: recipesPath(), label: "전체 추천" }
      : { href: "/add", label: "재료 등록" };
    return (
      <>
        {clickLog}
        {filterHeader}
        {result.has_inventory && sourceFilter}
        <div className="flex flex-col items-center gap-4 px-5 py-16">
          <p role="status" className="text-ink-sub">
            {result.has_inventory ? "맞는 레시피 없음" : "등록된 재료 없음"}
          </p>
          <Link
            href={action.href}
            className={cn(buttonVariants({ variant: "main", size: "cta" }), "h-11")}
          >
            {action.label}
          </Link>
        </div>
      </>
    );
  }

  // 재료가 더 필요한 레시피는 재료 상세에서 열었을 때만 있다
  return (
    <>
      {clickLog}
      {filterHeader}
      {sourceFilter}
      {result.recipes.length > 0 && <RecommendedGroups recipes={result.recipes} entry={entry} />}
      {needsMore.length > 0 && (
        <RecipeGroup
          id="needs-more"
          title="재료가 더 필요한 레시피"
          recipes={needsMore}
          entry={entry}
          pageSize={GROUP_PAGE_SIZE}
        />
      )}
    </>
  );
}

// SNS 레시피만 볼 때의 목록 (시안 03 SNS 레시피). 추천 조건을 통과한 것을 나누지 않고 한 목록으로 보여 주고,
// 그 아래에 재료가 더 필요한 SNS 레시피를 둔다. 통과한 것이 없으면 목록 자리에 없다고 알린다
function SnsRecipes({ recipes, needsMore, allHref, entry }: {
  recipes: DisplayRecipe[];
  needsMore: DisplayRecipe[];
  allHref: string;
  entry: RecipeEntry;
}) {
  return (
    <>
      {recipes.length > 0 ? (
        <section aria-labelledby="sns-recipes" className="px-5 pb-5">
          <h2 id="sns-recipes" className="pb-2.5 text-[13px] break-keep text-ink-sub tabular-nums">
            SNS 레시피 {recipes.length}개 · 필수 재료가 1개까지만 부족한 것
          </h2>
          <ul className="flex flex-col gap-2.5">
            {recipes.map((recipe) => (
              <li key={recipe.recipe_id}>
                <RecipeCard recipe={recipe} entry={entry} />
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <div className="flex flex-col items-center gap-1.5 px-5 pt-5 pb-5.5 text-center break-keep">
          <p role="status" className="text-[17px] font-extrabold">지금 재료로 만들 수 있는 SNS 레시피 없음</p>
          <p className="text-[13px] text-ink-sub">필수 재료가 1개까지만 부족한 레시피만 보임</p>
          {/* 높이는 시안대로 40px이고 누르는 곳만 44px이다 */}
          <Link
            href={allHref}
            className={cn(buttonVariants({ variant: "sub", size: "cta" }), "relative mt-2 h-10 text-sm font-bold before:absolute before:-inset-x-px before:-inset-y-[3px]")}
          >
            SNS 레시피 해제
          </Link>
        </div>
      )}
      {needsMore.length > 0 && (
        <div className="relative pt-4 before:absolute before:inset-x-5 before:top-0 before:border-t before:border-line">
          <RecipeGroup
            id="sns-needs-more"
            title="재료가 조금 더 필요한 SNS 레시피"
            recipes={needsMore}
            entry={entry}
            pageSize={GROUP_PAGE_SIZE}
            initialCount={SNS_NEEDS_MORE_COUNT}
          />
        </div>
      )}
    </>
  );
}

// 추천 레시피의 두 영역 (설계 문서 6-5). 서버가 준 순서 그대로 나누기만 한다.
// 첫 영역은 모두 보여 주고, 비어 있으면 없다고 알린다. 둘째 영역은 첫 영역이 5개 이상이면 접어 둔다
function RecommendedGroups({ recipes, entry }: { recipes: DisplayRecipe[]; entry: RecipeEntry }) {
  const { ready, one_missing, initial_count, priority_count } = splitByTier(recipes);
  return (
    <>
      <RecipeGroup title="필수 재료를 모두 보유한 레시피" recipes={ready} entry={entry} />
      {one_missing.length > 0 && (
        <RecipeGroup
          id="one-missing"
          title="필수 재료 하나가 부족한 레시피"
          recipes={one_missing}
          entry={entry}
          pageSize={GROUP_PAGE_SIZE}
          initialCount={initial_count}
          firstCount={priority_count || GROUP_PAGE_SIZE}
        />
      )}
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
      {/* 출처 필터(source-filter.tsx) 자리. 검색 결과와 빈 냉장고에는 필터가 없어서 이만큼 올라간다 */}
      <div aria-hidden className="mb-0.5 h-8.5 w-39 rounded-sm bg-ink/5 motion-safe:animate-pulse" />
      {[0, 1, 2, 3].map((index) => (
        <RecipeCardSkeleton key={index} />
      ))}
    </div>
  );
}
