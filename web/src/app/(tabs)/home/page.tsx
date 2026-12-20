import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { io } from "next/cache";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { IngredientCard } from "@/components/ingredient/ingredient-card";
import { RetryButton } from "@/components/retry-button";
import { UndoToast } from "@/components/undo-toast";
import { getTodayKST } from "@/lib/expiry";
import { summarizeHome } from "@/lib/home-dashboard";
import { fetchAllRows } from "@/lib/supabase/fetch-all-rows";
import { createClient } from "@/lib/supabase/server";
import { RecommendedRecipes, RecommendedRecipesSkeleton } from "./recommended-recipes";
import { SectionHeader, SectionLink } from "./section-header";
import { StorageSummary } from "./storage-summary";

// 홈 대시보드 (HOME-1). 첫 화면이다 (/ → /home).
// 알림을 못 받는 사람도 앱을 열면 곧 상하는 재료가 바로 보이게 한다 (설계 문서 4장 소비기한 알림).
// 위에서부터 임박 식재료, 오늘의 추천 레시피, 냉장고 현황. 재료가 하나도 없으면 첫 재료 등록 안내만 보여 준다.
// 등록·수정·다 먹음 뒤 바로 반영되도록 캐시하지 않고 요청마다 읽는다. 바꾸는 쪽이 revalidatePath("/home")을 부른다.
export default function HomePage() {
  return (
    <div className="flex flex-1 flex-col">
      <header className="flex h-14 items-center px-4">
        <h1 className="text-lg font-semibold">홈</h1>
      </header>
      {/* 로그인 쿠키로 DB를 읽어서 Suspense로 감싼다 (Cache Components). 제목은 먼저 뜬다 */}
      <Suspense fallback={<p className="px-4 text-muted-foreground">불러오는 중</p>}>
        <Dashboard />
      </Suspense>
      {/* 임박 재료를 눌러 상세에서 다 먹음·버림을 누르고 돌아오면 5초 동안 되돌리기를 보여 준다 (냉장고와 같다) */}
      <UndoToast />
    </div>
  );
}

async function Dashboard() {
  // 화면을 미리 그릴 때 아래 로그인 확인 요청이 끊기지 않게 실제 요청이 왔을 때만 실행한다 (냉장고 목록과 같은 처리)
  await io();
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  // 인증 서버의 5xx나 네트워크 장애는 로그인 문제가 아니라 잠깐의 장애다 (냉장고 목록과 같은 기준)
  if (isAuthRetryableFetchError(authError)) {
    console.error("홈: 인증 서버 일시 장애", authError.status);
    return <Notice />;
  }
  // 로그인하지 않은 사용자는 proxy가 먼저 로그인 화면으로 보낸다 (AUTH-2).
  // 여기 오는 것은 세션이 취소됐는데 토큰이 남은 경우뿐이다. 로그인하면 기본 화면인 홈으로 돌아온다
  if (!user) redirect("/login");

  // 냉장고 목록(fridge/page.tsx)과 같은 조건, 같은 순서로 읽는다. 그래야 임박 재료가 냉장고 목록과 같은 순서로 보인다.
  // 정렬: 소비기한 가까운 순, 소비기한 없는 재료는 맨 아래, 같으면 최근에 넣은 것 위, 마지막은 id.
  // 사용자별 행은 RLS에 더해 user_id로 한 번 더 제한한다
  const result = await fetchAllRows((from, to) =>
    supabase
      .from("inventory")
      .select("id, ingredient_id, quantity, unit, expires_at, expires_source, storage_type, ingredients (name)", {
        count: "exact",
      })
      .eq("user_id", user.id)
      .eq("status", "active")
      .order("expires_at", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to),
  );
  if (result.error) {
    console.error("홈: 재료 읽기 실패", result.error);
    return <Notice />;
  }

  // 오늘은 서버에서 한 번 정해 넘긴다. 화면에서 다시 구하면 자정 무렵 서버와 하루 차이가 날 수 있다
  const today = getTodayKST();
  const summary = summarizeHome(result.data, today);

  if (summary.total === 0) {
    return (
      <div className="flex flex-col items-center gap-4 px-4 py-16">
        <p role="status" className="text-muted-foreground">
          등록된 재료 없음
        </p>
        {/* 오른쪽 아래 + 버튼이 주 버튼이라 이 버튼은 테두리만 둔다 (내 냉장고의 빈 화면과 같다) */}
        <Link
          href="/add"
          className="flex h-11 items-center rounded-lg border border-border px-4 text-base active:bg-muted"
        >
          재료 등록
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8 pt-2">
      {summary.expiringCount === 0 ? (
        <p role="status" className="px-4 text-muted-foreground">
          임박 재료 없음
        </p>
      ) : (
        <section aria-labelledby="home-expiring" className="flex flex-col gap-2 px-4">
          {/* 개수는 전체 임박·지남 수다. 5개까지만 보이고 나머지는 [전체 보기]의 냉장고 목록 맨 위에 있다 */}
          <SectionHeader
            id="home-expiring"
            title="임박 식재료"
            count={summary.expiringCount}
            action={<SectionLink href="/fridge">전체 보기</SectionLink>}
          />
          <ul className="flex flex-col gap-2">
            {summary.expiring.map((item) => (
              <li key={item.id}>
                {/* 재료 상세(FRIDGE-2)로 간다. 상세에서 뒤로 가면 홈으로 돌아온다 */}
                <Link href={`/fridge/${item.id}`} className="block rounded-lg active:bg-muted">
                  <IngredientCard
                    name={item.ingredients.name}
                    quantity={item.quantity}
                    unit={item.unit}
                    expiresAt={item.expires_at}
                    expiresSource={item.expires_source}
                    today={today}
                  />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* 추천 계산이 늦게 끝나도 임박 재료와 냉장고 현황은 먼저 보인다 */}
      <Suspense fallback={<RecommendedRecipesSkeleton />}>
        <RecommendedRecipes ingredientIds={summary.expiringIngredientIds} />
      </Suspense>

      <StorageSummary counts={summary.storageCounts} />
    </div>
  );
}

// 원인 + 다음 행동 (DESIGN.md 2장)
function Notice() {
  return (
    <div className="flex items-center justify-between gap-3 px-4">
      <p role="status">불러오지 못함</p>
      <RetryButton />
    </div>
  );
}
