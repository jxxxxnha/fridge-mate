import { Suspense } from "react";
import { redirect } from "next/navigation";
import { io } from "next/cache";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { dailyMagnets } from "@/lib/daily-magnets";
import { getTodayKST } from "@/lib/expiry";
import { summarizeHome } from "@/lib/home-dashboard";
import { readShoppingList } from "@/lib/shopping-list";
import { fetchAllRows } from "@/lib/supabase/fetch-all-rows";
import { createClient } from "@/lib/supabase/server";
import { DateMagnets } from "./date-magnets";
import { FridgeDoor } from "./fridge-door";
import { Polaroid } from "./polaroid";
import { ShoppingNote } from "./shopping-note";
import { MemoError, TodayMemo } from "./today-memo";

// 홈 (HOME-1, DESIGN-4 시안 01 닫힌 냉장고 문). 첫 화면이다 (/ → /home).
// 알림을 못 받는 사람도 앱을 열면 곧 상하는 재료가 바로 보이게 한다 (설계 문서 4장 소비기한 알림).
// 문에 오늘 날짜 자석, 장보기 목록 포스트잇, 임박 재료 메모, 오늘의 추천 레시피 폴라로이드를 붙인다. [냉장고 열기]는 fridge-door.tsx에 있다.
// 등록·수정·다 먹음 뒤 바로 반영되도록 캐시하지 않고 요청마다 읽는다. 바꾸는 쪽이 revalidatePath("/home")을 부른다.
export default function HomePage() {
  return (
    <FridgeDoor>
      {/* 로그인 쿠키로 DB를 읽어서 Suspense로 감싼다 (Cache Components). 문 그림과 [냉장고 열기]는 먼저 뜬다 */}
      <Suspense
        fallback={
          <p role="status" className="sr-only">
            불러오는 중
          </p>
        }
      >
        <DoorItems />
      </Suspense>
    </FridgeDoor>
  );
}

async function DoorItems() {
  // 화면을 미리 그릴 때 아래 로그인 확인 요청이 끊기지 않게 실제 요청이 왔을 때만 실행한다 (냉장고 목록과 같은 처리)
  await io();
  // 오늘은 서버에서 한 번 정한다. 날짜 자석, 메모의 남은 날, 오늘의 자석이 모두 이 날짜를 쓴다.
  // 화면에서 다시 구하면 자정 무렵 서버와 하루 차이가 날 수 있다
  const today = getTodayKST();
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  // 인증 서버의 5xx나 네트워크 장애는 로그인 문제가 아니라 잠깐의 장애다 (냉장고 목록과 같은 기준).
  // 사용자를 몰라서 이때만 모두에게 같은 자석을 붙인다
  if (isAuthRetryableFetchError(authError)) {
    console.error("홈: 인증 서버 일시 장애", authError.status);
    return (
      <>
        <DateMagnets today={today} />
        <MemoError magnet={dailyMagnets(today).memo} />
      </>
    );
  }
  // 로그인하지 않은 사용자는 proxy가 먼저 로그인 화면으로 보낸다 (AUTH-2).
  // 여기 오는 것은 세션이 취소됐는데 토큰이 남은 경우뿐이다. 로그인하면 기본 화면인 홈으로 돌아온다
  if (!user) redirect("/login");

  const magnets = dailyMagnets(today, { userId: user.id });
  // 담은 장보기 목록은 재고와 같이 읽기 시작하고, 늦어도 날짜와 메모는 먼저 보인다
  const shoppingNote = (
    <Suspense fallback={null}>
      <ShoppingNote list={readShoppingList(supabase, user.id)} magnet={magnets.shopping} />
    </Suspense>
  );

  // 냉장고 목록(fridge/page.tsx)과 같은 조건, 같은 순서로 읽는다. 그래야 메모의 임박 재료가 냉장고 목록과 같은 순서로 보인다.
  // 정렬: 소비기한 가까운 순, 소비기한 없는 재료는 맨 아래, 같으면 최근에 넣은 것 위, 마지막은 id.
  // 사용자별 행은 RLS에 더해 user_id로 한 번 더 제한한다
  const result = await fetchAllRows((from, to) =>
    supabase
      .from("inventory")
      .select("id, ingredient_id, expires_at, ingredients (name)", { count: "exact" })
      .eq("user_id", user.id)
      .eq("status", "active")
      .order("expires_at", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to),
  );
  if (result.error) {
    console.error("홈: 재료 읽기 실패", result.error);
    return (
      <>
        <DateMagnets today={today} />
        {shoppingNote}
        <MemoError magnet={magnets.memo} />
      </>
    );
  }

  const summary = summarizeHome(result.data, today);

  return (
    <>
      <DateMagnets today={today} />
      {shoppingNote}
      <TodayMemo
        total={summary.total}
        items={summary.expiring.map(({ item, daysLeft }) => ({
          id: item.id,
          name: item.ingredients.name,
          daysLeft,
        }))}
        expiringCount={summary.expiringCount}
        expiredCount={summary.expiredCount}
        magnet={magnets.memo}
      />
      {/* 재료가 하나도 없으면 추천이 의미가 없어서 폴라로이드를 붙이지 않는다 (예전 홈도 첫 재료 등록 안내만 보여 줬다).
          추천 계산이 늦게 끝나도 날짜와 메모는 먼저 보인다 */}
      {summary.total > 0 && (
        <Suspense fallback={null}>
          <Polaroid ingredientIds={summary.expiringIngredientIds} magnet={magnets.polaroid} />
        </Suspense>
      )}
    </>
  );
}
