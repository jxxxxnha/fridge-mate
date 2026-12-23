import { Suspense, type CSSProperties, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { io } from "next/cache";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { cn } from "cn";
import { getIngredientPhoto } from "@/components/ingredient/ingredient-photos";
import { RetryButton } from "@/components/retry-button";
import { UndoToast } from "@/components/undo-toast";
import { formatDaysLeft, getTodayKST } from "@/lib/expiry";
import { layoutFridge, pourTiming, recentItemIds, type PlacedItem } from "@/lib/fridge-layout";
import { summarizeHome } from "@/lib/home-dashboard";
import { recipesPath } from "@/lib/recipes-path";
import { fetchAllRows } from "@/lib/supabase/fetch-all-rows";
import { createClient } from "@/lib/supabase/server";
import { FridgePrompt } from "./fridge-prompt";
import { FridgeScene, SceneLoading, ScenePage } from "./fridge-scene";
import { ScenePager } from "./scene-pager";
import { ss, sx, sy } from "./scene-units";
import { ShakeButton } from "./shake-button";

// 내 냉장고 · 냉장고 안 (DESIGN-4 시안 02). 냉장고 탭의 첫 화면이다. 홈의 [냉장고 열기]와 재료 등록을 마친 뒤 여기로 온다.
// 냉장·냉동 재료를 선반에 놓고(fridge-layout.ts) 임박 재료에 남은 날 꼬리표를 단다. 재료를 누르면 재료 상세로 간다.
// 한 장보다 많으면 옆으로 넘겨 본다 (scene-pager.tsx).
// 아래: 개수 줄과 [목록으로 보기](→ /fridge/list), [냉장고 털기](→ 완료 창, shake-button.tsx).
// 움직임 (DESIGN-5, globals.css의 fm-*): 임박 재료 흔들림, 방금 등록한 재료 튀어나옴, 털기와 닫기. 홈에서 문이 열리는 것은 lib/door-opening.ts.
// 등록·수정·다 먹음 뒤 바로 반영되도록 캐시하지 않고 요청마다 읽는다.
// 바꾸는 쪽이 revalidatePath("/fridge", "layout")를 불러 장면과 목록을 같이 새로 그린다
// ?added=1: 등록 화면이 저장을 마치고 보낸 것. 방금 넣은 재료가 튀어나온다 (fridge-layout.ts의 recentItemIds)
type FridgeSearchParams = Promise<{ added?: string | string[] }>;

export default function FridgePage({ searchParams }: { searchParams: FridgeSearchParams }) {
  return (
    <>
      <FridgeScene>
        {/* 로그인 쿠키로 DB를 읽어서 Suspense로 감싼다 (Cache Components). 냉장고 안 그림은 먼저 뜬다 */}
        <Suspense fallback={<SceneLoading />}>
          <SceneItems searchParams={searchParams} />
        </Suspense>
      </FridgeScene>
      {/* 상세에서 다 먹음·버림을 누르고 돌아오면 5초 동안 되돌리기를 보여 준다 (FRIDGE-3). [냉장고 털기]를 가리지 않게 그 위에 띄운다 */}
      <UndoToast aboveShake />
    </>
  );
}

async function SceneItems({ searchParams }: { searchParams: FridgeSearchParams }) {
  // 화면을 미리 그릴 때 아래 로그인 확인 요청이 끊기지 않게 실제 요청이 왔을 때만 실행한다 (냉장고 목록과 같은 처리)
  await io();
  const added = (await searchParams).added === "1";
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
      .select("id, ingredient_id, expires_at, storage_type, created_at, ingredients (name)", { count: "exact" })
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
  // 임박 수와 털기 뒤 레시피를 거를 재료는 홈 메모와 같은 계산이다 (실온 재료 포함, 0~3일 남음. 지난 재료는 세지 않는다)
  const summary = summarizeHome(result.data, today);
  const filteredHref = recipesPath({ ingredientIds: summary.expiringIngredientIds });
  const empty = layout.fridge + layout.freezer === 0;

  // 방금 등록하고 왔으면 최근에 넣은 재료가 튀어나온다. 그 재료가 있는 맨 앞 장을 펴서 보이게 한다
  const newIds = added ? recentItemIds(result.data) : new Set<number>();
  const startPage = layout.pages.findIndex((items) => items.some((item) => newIds.has(item.id)));
  // 털기는 첫 장만 움직인다 (털기를 누르면 첫 장으로 돌아간다)
  const pour = pourTiming(layout.pages[0]);

  return (
    <>
      {/* 한 장(냉동 3칸, 냉장 11칸)보다 많으면 옆으로 넘겨 본다. 칸 이름의 수는 장마다 같은 전체 수다 */}
      <ScenePager pageCount={layout.pages.length} startPage={startPage < 0 ? null : startPage} clearAdded={added}>
        {layout.pages.map((items, index) => {
          const newOnPage = items.filter((item) => newIds.has(item.id));
          return (
            <ScenePage key={index} index={index}>
              <ZoneLabel top={84}>냉동 {layout.freezer}</ZoneLabel>
              <ZoneLabel top={232}>냉장 {layout.fridge}</ZoneLabel>
              {items.map((item, order) => (
                <SceneItem
                  key={item.id}
                  item={item}
                  order={order}
                  pourDelay={index === 0 ? pour.delays[order] : 0}
                  newOrder={newIds.has(item.id) ? newOnPage.indexOf(item) : null}
                />
              ))}
              {empty && (
                <p className="absolute inset-x-0 text-center text-[22px] font-extrabold" style={{ top: sy(400) }}>
                  텅 빈 냉장고
                </p>
              )}
            </ScenePage>
          );
        })}
      </ScenePager>
      {/* 털기 완료 창 뒤를 어둡게 하는 층. 임박 재료(z 35)만 이 위로 올라온다 (globals.css의 fm-dim) */}
      <div aria-hidden className="fm-dim" />
      {/* 아래 버튼 줄은 줄이지 않고 화면 바닥 기준으로 둔다. 탭 바(65px) 위 18px에 [냉장고 털기], 그 위 8px에 개수 줄 */}
      <div
        className="fm-hide-on-pour absolute right-1 left-5 z-10 flex h-8 items-center justify-between gap-2 text-sm font-medium"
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
        disabled={empty}
        urgentCount={summary.expiringCount}
        ingredientIds={summary.expiringIngredientIds}
        filteredHref={filteredHref}
        pourMs={pour.endAt}
        // 창을 닫으면 첫 장의 재료가 70ms씩 늦게 0.45초 동안 튀어나온다 (시안)
        settleMs={Math.max(0, layout.pages[0].length - 1) * 70 + 450}
      />
      {/* 홈 화면에 추가할지(NOTI-6), 알림을 켤지(NOTI-3) 묻는다. 재료를 처음 저장하면 여기로 온다 */}
      <FridgePrompt hasItems={summary.total > 0} aboveShake />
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

/** 남은 날 꼬리표와 털기 뒤 "먼저 쓰기" 꼬리표의 모양 */
const TAG_CLASS =
  "absolute -bottom-2.5 left-1/2 -translate-x-1/2 rounded-sm bg-door-warn px-[7px] py-0.5 text-[11px] font-bold whitespace-nowrap text-white";

type SceneItemProps = {
  item: PlacedItem;
  /** 장 안의 순서. 털기 창을 닫으면 이 순서로 70ms씩 늦게 제자리에 튀어나온다 (시안) */
  order: number;
  /** 털기 때 떨어지기 시작하는 시간(ms). 털기는 첫 장만 움직여서 다른 장은 0이다 */
  pourDelay: number;
  /** 방금 등록한 재료면 그 장의 새 재료 중 몇 번째인지. 이 순서로 70ms씩 늦게 튀어나온다 */
  newOrder: number | null;
};

// 재료 하나는 3겹이다: Link(가로 이동) > fm-y(세로 이동, 튀어나옴) > fm-r(회전, 크기) > fm-pic(놓인 기울기).
// 움직임은 globals.css의 fm-*가 맡는다. 여기서는 칸마다 다른 털기 값만 넣는다
function SceneItem({ item, order, pourDelay, newOrder }: SceneItemProps) {
  const photo = getIngredientPhoto(item.name);
  // 임박과 지남만 꼬리표를 단다. 글자는 냉장고 목록의 남은 날과 같다
  const tag = item.urgent ? formatDaysLeft(item.daysLeft) : null;
  // 흔들림, 털기 뒤의 빛과 "먼저 쓰기"는 0~3일 남은 재료만이다.
  // 지난 재료는 먹으라는 뜻으로 읽히지 않게 꼬리표만 달고, 털기 때는 다른 재료처럼 흐려진다 (홈 메모와 같다)
  const useFirst = item.urgent && !item.expired;
  const { slot } = item;

  return (
    <Link
      href={`/fridge/${item.id}`}
      aria-label={tag ? `${item.name} ${tag}` : item.name}
      // 달걀처럼 작은 재료도 짧은 화면에서 누르는 곳이 44px보다 작아지지 않게 둘레를 4px 넓힌다
      className={cn(
        "fm-item absolute after:absolute after:-inset-1 active:opacity-70",
        useFirst && "fm-urgent",
        newOrder !== null && "fm-new",
      )}
      style={
        {
          // 칸 가운데에 맞춘다. 화면이 짧아 세로만 줄면 그림 크기(--sv)와 가로 자리(--su)의 비율이 달라진다
          left: `calc(${sx(slot.cx)} - ${ss(item.size / 2)})`,
          top: sy(item.y),
          width: ss(item.size),
          height: ss(item.size),
          zIndex: slot.z,
          // 털기 때 떨어질 자리와 모양 (시안 fridge-layout.js와 같은 값). 가로는 --su, 세로는 --sv로 잰다
          "--tx": `calc(var(--su) * ${slot.tx})`,
          "--ty": ss(slot.ty),
          "--hop": ss(slot.hop),
          "--sp": `${slot.spin}deg`,
          "--sc": slot.sc,
          "--du": `${slot.du}ms`,
          "--dl": `${pourDelay}ms`,
          "--pd": `${order * 70}ms`,
          ...(newOrder !== null && { "--nd": `${newOrder * 70}ms` }),
        } as CSSProperties
      }
    >
      <span className="fm-y">
        <span className="fm-r">
          {/* 사진만 기울여 놓는다. 그림 없는 원은 똑바로 둔다 (시안) */}
          <span className="fm-pic" style={{ "--r": `${photo ? item.rotate : 0}deg` } as CSSProperties}>
            {photo ? (
              <>
                {/* 털기 뒤 "먼저 쓰기" 재료 뒤에서 켜지는 주황 빛 */}
                {useFirst && <PhotoImage src={photo} className="fm-glow drop-shadow-glow" />}
                <PhotoImage src={photo} className="drop-shadow-item" />
              </>
            ) : (
              <>
                {useFirst && <span className="fm-glow absolute inset-0 rounded-full shadow-glow" />}
                {/* 사진이 없는 재료는 연두 원에 이름 첫 글자 (시안의 우유) */}
                <span
                  className="absolute inset-0 flex items-center justify-center rounded-full bg-main-tint font-extrabold text-scene-initial shadow-item"
                  style={{ fontSize: ss(22) }}
                >
                  {item.name.slice(0, 1)}
                </span>
              </>
            )}
          </span>
        </span>
        {/* 꼬리표는 재료를 따라 떨어지지만 돌지는 않는다 (시안). 털기 뒤에는 "먼저 쓰기"로 바뀐다 */}
        {tag && (
          <>
            <span className={cn("fm-tag", TAG_CLASS)}>{tag}</span>
            {useFirst && (
              <span aria-hidden className={cn("fm-tag fm-tag-first", TAG_CLASS)}>
                먼저 쓰기
              </span>
            )}
          </>
        )}
      </span>
    </Link>
  );
}

function PhotoImage({ src, className }: { src: string; className: string }) {
  return (
    <Image
      src={src}
      alt=""
      width={132}
      height={132}
      // 이미 작게 줄여 둔 파일이라 서버에서 다시 줄이지 않는다
      unoptimized
      className={cn("absolute inset-0 size-full object-contain", className)}
    />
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
