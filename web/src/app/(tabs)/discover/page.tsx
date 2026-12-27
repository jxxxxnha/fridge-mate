import { Suspense } from "react";
import { redirect, unstable_rethrow } from "next/navigation";
import { connection } from "next/server";
import { RetryButton } from "@/components/retry-button";
import {
  getDiscoverRecipes,
  RecommendationUnauthorizedError,
  type DiscoverResult,
} from "@/lib/recipe-recommendation-data";
import { DiscoverCardSkeleton } from "./discover-card";
import { DiscoverFeed } from "./discover-feed";
import { DiscoverFrame } from "./discover-frame";

// 레시피 넘겨 보기. 한 화면에 레시피를 하나씩 보여 주고 위로 밀어 다음 레시피를 본다.
// 냉장고가 비었거나 온보딩을 하지 않았어도 볼 수 있다. 레시피 탭의 [넘겨 보기]로 온다.
// 온보딩을 마치지 않은 사람은 로그인한 뒤와 홈을 열 때 여기로 온다 (afterLoginPath, onboarding-gate.tsx).
// 처음 10개만 여기서 읽고, 나머지는 화면(discover-feed.tsx)이 /api/recipes/discover에서 이어 받는다.
export default function DiscoverPage() {
  return (
    // 로그인 쿠키로 DB를 읽어서 Suspense로 감싼다 (Cache Components). 제목은 먼저 뜬다
    <Suspense
      fallback={
        <DiscoverFrame>
          <DiscoverCardSkeleton />
        </DiscoverFrame>
      }
    >
      <Discover />
    </Suspense>
  );
}

async function Discover() {
  // 오늘 날짜(임박 판단)와 섞는 순서를 요청마다 새로 정한다 (추천 목록과 같은 처리)
  await connection();
  let initial: DiscoverResult;
  try {
    initial = await getDiscoverRecipes();
  } catch (error) {
    unstable_rethrow(error);
    // 로그인하지 않은 사용자는 proxy가 먼저 로그인 화면으로 보낸다. 여기 오는 것은 세션이 취소됐는데 토큰이 남은 경우다
    if (error instanceof RecommendationUnauthorizedError) {
      redirect(`/login?${new URLSearchParams({ next: "/discover" })}`);
    }
    console.error("레시피 넘겨 보기: 조회 실패", error);
    return (
      <DiscoverFrame>
        <div className="flex items-center justify-between gap-3 px-5">
          <p role="status">불러오지 못함</p>
          <RetryButton />
        </div>
      </DiscoverFrame>
    );
  }
  return <DiscoverFeed initial={initial} />;
}
