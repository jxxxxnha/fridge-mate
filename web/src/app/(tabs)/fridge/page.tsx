import { Suspense } from "react";
import { redirect } from "next/navigation";
import { io } from "next/cache";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { RetryButton } from "@/components/retry-button";
import { UndoToast } from "@/components/undo-toast";
import { getTodayKST, isStorageType } from "@/lib/expiry";
import { fetchAllRows } from "@/lib/supabase/fetch-all-rows";
import { createClient } from "@/lib/supabase/server";
import { FridgeList, type FridgeItem } from "./fridge-list";
import { PushPrompt } from "./push-prompt";

// 내 냉장고 목록 (FRIDGE-1). Layer 1에서는 첫 화면이다 (/ → /fridge).
// 상태가 있음(active)인 내 재료만 소비기한 가까운 순으로 보여 준다.
// 등록 직후 돌아왔을 때 새 재료가 바로 보이도록 캐시하지 않고 요청마다 읽는다.
// 등록 쪽(직접 입력, 인식 결과 저장)도 저장 후 revalidatePath("/fridge")를 부른다.
export default function FridgePage({ searchParams }: PageProps<"/fridge">) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="flex h-14 items-center px-4">
        <h1 className="text-lg font-semibold">내 냉장고</h1>
      </header>
      {/* 로그인 쿠키로 DB를 읽어서 Suspense로 감싼다 (Cache Components). 제목은 먼저 뜬다 */}
      <Suspense fallback={<p className="px-4 text-muted-foreground">불러오는 중</p>}>
        <Inventory searchParams={searchParams} />
      </Suspense>
      {/* 상세에서 다 먹음·버림을 누르고 돌아오면 5초 동안 되돌리기를 보여 준다 (FRIDGE-3) */}
      <UndoToast />
    </div>
  );
}

// 원인 + 다음 행동 (DESIGN.md 2장)
function Notice({ message, action }: { message: string; action: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4">
      <p role="status">{message}</p>
      {action}
    </div>
  );
}

async function Inventory({ searchParams }: Pick<PageProps<"/fridge">, "searchParams">) {
  // 화면을 미리 그릴 때는 아래 로그인 확인(getUser) 요청이 미리 그리기가 끝나면서 끊긴다.
  // 그러면 status 0의 일시 장애로 보여 "인증 서버 일시 장애" 로그가 남는다. 실제 요청이 왔을 때만 실행한다 (layout.tsx와 같은 처리)
  await io();
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  // 인증 서버의 5xx나 네트워크 장애는 로그인 문제가 아니라 잠깐의 장애다 (확인 화면과 같은 기준)
  if (isAuthRetryableFetchError(authError)) {
    console.error("냉장고 목록: 인증 서버 일시 장애", authError.status);
    return <Notice message="불러오지 못함" action={<RetryButton />} />;
  }
  // 로그인하지 않은 사용자는 proxy가 먼저 로그인 화면으로 보낸다 (AUTH-2).
  // 여기 오는 것은 다른 기기에서 로그아웃해 세션이 취소됐는데 토큰이 아직 남은 경우뿐이다.
  // 로그인 화면으로 보내고, 로그인하면 보던 탭으로 돌아오게 한다
  if (!user) {
    const { tab } = await searchParams;
    const next = typeof tab === "string" && isStorageType(tab) ? `/fridge?tab=${tab}` : "/fridge";
    redirect(`/login?${new URLSearchParams({ next })}`);
  }

  // 사용자별 행은 RLS에 더해 user_id로 한 번 더 제한한다.
  // 정렬: 소비기한 가까운 순, 소비기한 없는 재료는 맨 아래, 같으면 최근에 넣은 것 위.
  // 마지막 id는 넣은 시각까지 같을 때 순서가 매번 바뀌지 않게 하고, 나눠 읽을 때 쪽 사이 순서를 고정한다.
  const result = await fetchAllRows((from, to) =>
    supabase
      .from("inventory")
      .select(
        "id, quantity, unit, expires_at, expires_source, storage_type, ingredients (name, shelf_life_fridge_days, shelf_life_freezer_days, shelf_life_room_days, ingredient_aliases (alias))",
        { count: "exact" },
      )
      .eq("user_id", user.id)
      .eq("status", "active")
      .order("expires_at", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to),
  );
  if (result.error) {
    console.error("냉장고 목록: 재료 읽기 실패", result.error);
    return <Notice message="불러오지 못함" action={<RetryButton />} />;
  }

  const items: FridgeItem[] = result.data.map((row) => {
    const ingredient = row.ingredients;
    return {
      id: row.id,
      name: ingredient.name,
      quantity: row.quantity,
      unit: row.unit,
      expiresAt: row.expires_at,
      expiresSource: row.expires_source,
      storageType: row.storage_type,
      // 검색할 때 이름과 같이 본다 ("계란" → 달걀). 별명은 재료 사전에 딸린 공용 데이터다 (DATA-4)
      aliases: ingredient.ingredient_aliases.map(({ alias }) => alias),
      // 물·소금처럼 사전에 어느 위치의 기본 소비기한도 없는 재료는 "기한 없음"이다 (ingredients-README.md).
      // 소비기한을 직접 넣었으면 그 날짜를 보여 준다
      noExpiry:
        row.expires_at === null &&
        ingredient.shelf_life_fridge_days === null &&
        ingredient.shelf_life_freezer_days === null &&
        ingredient.shelf_life_room_days === null,
    };
  });

  // 오늘은 서버에서 한 번 정해 넘긴다. 화면에서 다시 구하면 자정 무렵 서버와 하루 차이가 날 수 있다
  return (
    <>
      <FridgeList items={items} today={getTodayKST()} />
      {/* 첫 재료를 저장하고 돌아온 직후부터, 고를 때까지 앱을 열 때마다 알림을 켤지 묻는다 (NOTI-3) */}
      {items.length > 0 && <PushPrompt />}
    </>
  );
}
