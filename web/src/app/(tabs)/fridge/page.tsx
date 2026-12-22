import { Suspense, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { redirect, unstable_rethrow } from "next/navigation";
import { io } from "next/cache";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { getIngredientPhoto } from "@/components/ingredient/ingredient-photos";
import { RetryButton } from "@/components/retry-button";
import { UndoToast } from "@/components/undo-toast";
import { formatDaysLeft, getTodayKST } from "@/lib/expiry";
import { layoutFridge, type PlacedItem } from "@/lib/fridge-layout";
import { summarizeHome } from "@/lib/home-dashboard";
import { getRecipeRecommendations, RecommendationUnauthorizedError } from "@/lib/recipe-recommendation-data";
import { recipesPath } from "@/lib/recipes-path";
import { fetchAllRows } from "@/lib/supabase/fetch-all-rows";
import { createClient } from "@/lib/supabase/server";
import { FridgePrompt } from "./fridge-prompt";
import { FridgeScene, SceneLoading } from "./fridge-scene";
import { ss, sx, sy } from "./scene-units";
import { ShakeButton, type RecipeLinkInfo } from "./shake-button";

// 내 냉장고 · 냉장고 안 (DESIGN-4 시안 02). 냉장고 탭의 첫 화면이다. 홈의 [냉장고 열기]와 재료 등록을 마친 뒤 여기로 온다.
// 냉장·냉동 재료를 선반에 놓고(fridge-layout.ts) 임박 재료에 남은 날 꼬리표를 단다. 재료를 누르면 재료 상세로 간다.
// 아래: 개수 줄과 [목록으로 보기](→ /fridge/list), [냉장고 털기](→ 완료 창, shake-button.tsx).
// 등록·수정·다 먹음 뒤 바로 반영되도록 캐시하지 않고 요청마다 읽는다.
// 바꾸는 쪽이 revalidatePath("/fridge", "layout")를 불러 장면과 목록을 같이 새로 그린다
export default function FridgePage() {
  return (
    <>
      <FridgeScene>
        {/* 로그인 쿠키로 DB를 읽어서 Suspense로 감싼다 (Cache Components). 냉장고 안 그림은 먼저 뜬다 */}
        <Suspense fallback={<SceneLoading />}>
          <SceneItems />
        </Suspense>
      </FridgeScene>
      {/* 상세에서 다 먹음·버림을 누르고 돌아오면 5초 동안 되돌리기를 보여 준다 (FRIDGE-3) */}
      <UndoToast />
    </>
  );
}

async function SceneItems() {
  // 화면을 미리 그릴 때 아래 로그인 확인 요청이 끊기지 않게 실제 요청이 왔을 때만 실행한다 (냉장고 목록과 같은 처리)
  await io();
  // 오늘은 서버에서 한 번 정한다. 화면에서 다시 구하면 자정 무렵 서버와 하루 차이가 날 수 있다
  const today = getTodayKST();
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  // 인증 서버의 5xx나 네트워크 장애는 로그인 문제가 아니라 잠깐의 장애다 (냉장고 목록과 같은 기준)
  if (isAuthRetryableFetchError(authError)) {
    console.error("냉장고 안: 인증 서버 일시 장애", authError.status);
    return <SceneError />;
  }
  // 로그인하지 않은 사용자는 proxy가 먼저 로그인 화면으로 보낸다 (AUTH-2).
  // 여기 오는 것은 세션이 취소됐는데 토큰이 남은 경우뿐이다. 로그인하면 이 화면으로 돌아온다
  if (!user) redirect(`/login?${new URLSearchParams({ next: "/fridge" })}`);

  // 냉장고 목록(list/page.tsx)과 같은 조건, 같은 순서로 읽는다. 남은 날이 같은 재료는 목록 순서대로 칸에 앉는다.
  // 사용자별 행은 RLS에 더해 user_id로 한 번 더 제한한다
  const result = await fetchAllRows((from, to) =>
    supabase
      .from("inventory")
      .select("id, ingredient_id, expires_at, storage_type, ingredients (name)", { count: "exact" })
      .eq("user_id", user.id)
      .eq("status", "active")
      .order("expires_at", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to),
  );
  if (result.error) {
    console.error("냉장고 안: 재료 읽기 실패", result.error);
    return <SceneError />;
  }

  const layout = layoutFridge(
    result.data.map((row) => ({
      id: row.id,
      name: row.ingredients.name,
      storageType: row.storage_type,
      expiresAt: row.expires_at,
    })),
    today,
  );
  // 임박 수와 털기 뒤 레시피를 거를 재료는 홈 메모와 같은 계산이다 (실온 재료 포함, 3일)
  const summary = summarizeHome(result.data, today);
  const filteredHref = recipesPath({ ingredientIds: summary.expiringIngredientIds });

  return (
    <>
      <ZoneLabel top={84}>냉동 {layout.freezer}</ZoneLabel>
      <ZoneLabel top={232}>냉장 {layout.fridge}</ZoneLabel>
      {layout.items.map((item) => (
        <SceneItem key={item.id} item={item} />
      ))}
      {layout.fridge + layout.freezer === 0 && (
        <p className="absolute inset-x-0 text-center text-[22px] font-extrabold" style={{ top: sy(400) }}>
          텅 빈 냉장고
        </p>
      )}
      {/* 아래 버튼 줄은 줄이지 않고 화면 바닥 기준으로 둔다. 탭 바(65px) 위 18px에 [냉장고 털기], 그 위 8px에 개수 줄 */}
      <div
        className="absolute right-1 left-5 z-10 flex h-8 items-center justify-between gap-2 text-sm font-medium"
        style={{ bottom: "calc(143px + env(safe-area-inset-bottom, 0px))" }}
      >
        <p className="whitespace-nowrap">
          냉장&nbsp;<b className="text-scene-count">{layout.fridge}</b>&nbsp;· 냉동&nbsp;<b>{layout.freezer}</b>&nbsp;· 임박&nbsp;
          <b>{summary.expiringCount}</b>
        </p>
        <Link href="/fridge/list" className="flex h-11 shrink-0 items-center rounded-sm px-2 active:bg-door-ink/5">
          목록으로 보기
        </Link>
      </div>
      <ShakeButton
        disabled={layout.items.length === 0}
        urgentCount={summary.expiringCount}
        filteredHref={filteredHref}
        recipes={findRecipes(summary.expiringIngredientIds)}
      />
      {/* 홈 화면에 추가할지(NOTI-6), 알림을 켤지(NOTI-3) 묻는다. 재료를 처음 저장하면 여기로 온다 */}
      <FridgePrompt hasItems={summary.total > 0} />
    </>
  );
}

/** 칸 이름 "냉동 N" "냉장 N". 화면이 짧아 장면이 줄어도 12px보다 작아지지 않는다 */
function ZoneLabel({ top, children }: { top: number; children: ReactNode }) {
  return (
    <p
      className="absolute font-bold tracking-[0.04em]"
      style={{ left: sx(20), top: sy(top), fontSize: `max(12px, ${ss(12)})` }}
    >
      {children}
    </p>
  );
}

function SceneItem({ item }: { item: PlacedItem }) {
  const photo = getIngredientPhoto(item.name);
  // 임박과 지남만 꼬리표를 단다. 글자는 냉장고 목록의 남은 날과 같다
  const tag = item.urgent ? formatDaysLeft(item.daysLeft) : null;

  return (
    <Link
      href={`/fridge/${item.id}`}
      aria-label={tag ? `${item.name} ${tag}` : item.name}
      // 달걀처럼 작은 재료도 짧은 화면에서 누르는 곳이 44px보다 작아지지 않게 둘레를 4px 넓힌다
      className="absolute after:absolute after:-inset-1 active:opacity-70"
      style={{
        // 칸 가운데에 맞춘다. 화면이 짧아 세로만 줄면 그림 크기(--sv)와 가로 자리(--su)의 비율이 달라진다
        left: `calc(${sx(item.slot.cx)} - ${ss(item.size / 2)})`,
        top: sy(item.y),
        width: ss(item.size),
        height: ss(item.size),
        zIndex: item.slot.z,
      }}
    >
      {photo ? (
        <Image
          src={photo}
          alt=""
          width={132}
          height={132}
          // 이미 작게 줄여 둔 파일이라 서버에서 다시 줄이지 않는다
          unoptimized
          className="size-full object-contain drop-shadow-item"
          style={{ rotate: `${item.rotate}deg` }}
        />
      ) : (
        // 사진이 없는 재료는 연두 원에 이름 첫 글자 (시안의 우유)
        <span
          className="flex size-full items-center justify-center rounded-full bg-main-tint font-extrabold text-scene-initial shadow-item"
          style={{ fontSize: ss(22) }}
        >
          {item.name.slice(0, 1)}
        </span>
      )}
      {tag && (
        <span className="absolute -bottom-2.5 left-1/2 -translate-x-1/2 rounded-sm bg-door-warn px-[7px] py-0.5 text-[11px] font-bold whitespace-nowrap text-white">
          {tag}
        </span>
      )}
    </Link>
  );
}

// 원인 + 다음 행동 (DESIGN.md 2장). 장면 가운데("텅 빈 냉장고" 자리)에 둔다
function SceneError() {
  return (
    <div className="absolute inset-x-0 flex flex-col items-center gap-3" style={{ top: sy(400) }}>
      <p role="status" className="text-base font-bold">
        불러오지 못함
      </p>
      <RetryButton />
    </div>
  );
}

/**
 * 털기 완료 창의 [요리하러 가기]가 갈 곳과 레시피 수. 추천 목록(RECIPE-3)과 같은 계산이다.
 * 임박 재료로 거른 추천이 있으면 그 목록, 없으면 전체 추천이다 (홈 폴라로이드와 같은 기준).
 * 추천 계산은 레시피 전체를 읽어서 늦게 끝난다. 기다리지 않고 Promise로 넘겨 완료 창이 받아 쓰게 한다.
 * 읽지 못하면 null이다. 창은 레시피 수 없이 거른 목록으로 보낸다
 */
async function findRecipes(ingredientIds: number[]): Promise<RecipeLinkInfo | null> {
  try {
    if (ingredientIds.length > 0) {
      const filtered = await getRecipeRecommendations({ ingredientIds });
      if (filtered.recipes.length > 0) return { href: recipesPath({ ingredientIds }), count: filtered.recipes.length };
    }
    const all = await getRecipeRecommendations();
    return { href: recipesPath(), count: all.recipes.length };
  } catch (error) {
    // Next.js가 렌더링 중에 던지는 내부 신호는 잡지 않고 그대로 넘긴다
    unstable_rethrow(error);
    // 세션이 취소됐는데 토큰이 남은 경우는 재료를 읽을 때 이미 로그인 화면으로 보냈다
    if (!(error instanceof RecommendationUnauthorizedError)) console.error("냉장고 안: 추천 조회 실패", error);
    return null;
  }
}
