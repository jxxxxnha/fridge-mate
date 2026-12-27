import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { io } from "next/cache";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import { getIngredientPhoto } from "@/components/ingredient/ingredient-photos";
import { RetryButton } from "@/components/retry-button";
import { buttonVariants } from "@/components/ui/button";
import { getTodayKST, isNoExpiry } from "@/lib/expiry";
import {
  countExpiringGroups,
  countRoomKinds,
  countUseFirst,
  layoutFridge,
  layoutRoom,
  pourTiming,
  recentItemIds,
  type PlacedItem,
} from "@/lib/fridge-layout";
import { summarizeHome } from "@/lib/home-dashboard";
import { recipesPath } from "@/lib/recipes-path";
import { fetchAllRows } from "@/lib/supabase/fetch-all-rows";
import { createClient } from "@/lib/supabase/server";
import { FridgePrompt } from "./fridge-prompt";
import { ScenePage, type ScenePlace } from "./fridge-scene";
import { SceneItem, ZoneLabel } from "./scene-item";
import { ScenePager } from "./scene-pager";
import { sy } from "./scene-units";
import { ShakeButton } from "./shake-button";

/** 장면의 주소 뒤에 붙는 값. added=1: 등록 화면이 저장을 마치고 보낸 것 (after-register.ts) */
export type SceneSearchParams = Promise<{ added?: string | string[] }>;

const PATHS = { fridge: "/fridge", room: "/fridge/room" } as const;
/** 오류 기록에 쓰는 화면 이름 */
const NAMES = { fridge: "냉장고 안", room: "실온 칸" } as const;

// 냉장고 안(/fridge)과 실온 칸(/fridge/room) 장면에 놓는 것: 재료, 칸 이름, 개수 줄, [냉장고 털기].
// 두 화면은 놓는 재료와 자리만 다르고 나머지는 같다. 그림 위에 얹기만 하므로 FridgeScene 안에서 쓴다
export async function SceneItems({ place, searchParams }: { place: ScenePlace; searchParams: SceneSearchParams }) {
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
    console.error(`${NAMES[place]}: 인증 서버 일시 장애`, authError.status);
    return <SceneError />;
  }
  // 로그인하지 않은 사용자는 proxy가 먼저 로그인 화면으로 보낸다 (AUTH-2).
  // 여기 오는 것은 세션이 취소됐는데 토큰이 남은 경우뿐이다. 로그인하면 이 화면으로 돌아온다
  if (!user) redirect(`/login?${new URLSearchParams({ next: PATHS[place] })}`);

  // 냉장고 목록(list/page.tsx)과 같은 조건, 같은 순서로 읽는다. 남은 날이 같은 재료는 목록 순서대로 칸에 앉는다.
  // 사용자별 행은 RLS에 더해 user_id로 한 번 더 제한한다
  const result = await fetchAllRows((from, to) =>
    supabase
      .from("inventory")
      .select(
        "id, ingredient_id, expires_at, storage_type, quantity, unit, created_at, updated_at, ingredients (name, shelf_life_fridge_days, shelf_life_freezer_days, shelf_life_room_days)",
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
    console.error(`${NAMES[place]}: 재료 읽기 실패`, result.error);
    return <SceneError />;
  }

  const rows = result.data.map((row) => ({
    id: row.id,
    ingredientId: row.ingredient_id,
    name: row.ingredients.name,
    storageType: row.storage_type,
    expiresAt: row.expires_at,
    quantity: row.quantity,
    unit: row.unit,
    noExpiry: isNoExpiry(row.expires_at, row.ingredients),
  }));
  // 같은 곳의 같은 재료는 아이콘 하나다. 개수 줄의 수도 묶음이 아니라 재료 종류 수다 (fridge-layout.ts의 groupRows)
  const layout = layoutFridge(rows, today);
  const pages = place === "room" ? layoutRoom(rows, today) : layout.pages;
  const roomRows = rows.filter((row) => row.storageType === "room");
  const counts = { fridge: layout.fridge, freezer: layout.freezer, room: countRoomKinds(rows) };
  const empty = pages[0].length === 0;

  // 개수 줄의 임박은 냉장·냉동·실온 모두에서 0~3일 남은 아이콘 수다 (모든 장). 지난 묶음은 세지 않는다.
  // 털기 완료 창의 수는 털기가 보여 주는 첫 장에서 빛나는 아이콘 수다. 털고 나서 빛나는 아이콘 수와 같다.
  // 이어지는 레시피는 홈 메모와 같은 계산이다 (이 화면의 임박 재료 모두. 둘째 장의 재료도 넣는다)
  const summary = summarizeHome(result.data, today);
  const here = summarizeHome(
    result.data.filter((row) => (row.storage_type === "room") === (place === "room")),
    today,
  );

  // 방금 등록하고 왔으면 최근에 넣은 재료가 튀어나온다. 그 재료가 있는 맨 앞 장을 펴서 보이게 한다.
  // 아이콘에 모인 묶음 중 하나라도 방금 넣었으면 그 아이콘이 튀어나온다
  const newIds = added ? recentItemIds(result.data) : new Set<number>();
  const isNew = (item: PlacedItem) => item.batches.some((batch) => newIds.has(batch.id));
  const startPage = pages.findIndex((items) => items.some(isNew));
  // 털기는 첫 장만 움직인다 (털기를 누르면 첫 장으로 돌아간다)
  const pour = pourTiming(pages[0]);

  return (
    <>
      {/* 한 장(냉동 3칸·냉장 11칸, 실온 16칸)보다 많으면 옆으로 넘겨 본다. 칸 이름의 수는 장마다 같은 전체 수다 */}
      <ScenePager pageCount={pages.length} startPage={startPage < 0 ? null : startPage} clearAdded={added}>
        {pages.map((items, index) => {
          const newOnPage = items.filter(isNew);
          return (
            <ScenePage key={index} index={index} place={place}>
              {place === "room" ? (
                <ZoneLabel top={84}>실온 {counts.room}</ZoneLabel>
              ) : (
                <>
                  <ZoneLabel top={84}>냉동 {counts.freezer}</ZoneLabel>
                  <ZoneLabel top={232}>냉장 {counts.fridge}</ZoneLabel>
                </>
              )}
              {items.map((item, order) => (
                <SceneItem
                  key={item.key}
                  item={item}
                  today={today}
                  order={order}
                  pourDelay={index === 0 ? pour.delays[order] : 0}
                  newOrder={isNew(item) ? newOnPage.indexOf(item) : null}
                />
              ))}
            </ScenePage>
          );
        })}
      </ScenePager>
      {empty && <SceneEmpty place={place} roomNames={roomRows.map((row) => row.name)} />}
      {/* 털기 완료 창 뒤를 어둡게 하는 층. 임박 재료(z 35)만 이 위로 올라온다 (globals.css의 fm-dim) */}
      <div aria-hidden className="fm-dim" />
      <CountRow place={place} counts={counts} expiring={countExpiringGroups(rows, today)} />
      <ShakeButton
        disabled={empty}
        urgentCount={countUseFirst(pages[0])}
        ingredientIds={here.expiringIngredientIds}
        filteredHref={recipesPath({ ingredientIds: here.expiringIngredientIds })}
        pourMs={pour.endAt}
        // 창을 닫으면 첫 장의 재료가 70ms씩 늦게 0.45초 동안 튀어나온다 (시안)
        settleMs={Math.max(0, pages[0].length - 1) * 70 + 450}
      />
      {/* 홈 화면에 추가할지(NOTI-6), 알림을 켤지(NOTI-3) 묻는다. 재료를 처음 저장하면 여기로 온다 */}
      <FridgePrompt hasItems={summary.total > 0} aboveShake />
    </>
  );
}

type Counts = { fridge: number; freezer: number; room: number };

// 아래 버튼 줄은 줄이지 않고 화면 바닥 기준으로 둔다. 탭 바(65px) 위 18px에 [냉장고 털기], 그 위 8px에 개수 줄.
// 이 화면에 놓인 재료의 수만 초록이다. 냉장고 안에서는 "실온 N"을 눌러 실온 칸으로 간다 (냉장고 안에는 실온 재료가 없다)
function CountRow({ place, counts, expiring }: { place: ScenePlace; counts: Counts; expiring: number }) {
  const cold = place === "fridge" ? "text-scene-count" : undefined;
  return (
    <p
      className={cn(
        "fm-hide-on-pour absolute left-5 z-10 text-sm font-medium whitespace-nowrap",
        // 실온 칸은 글자 뒤에 선반의 검은 발이 있어서 옅은 흰 바탕을 깐다.
        // 바탕의 왼쪽 끝을 [냉장고 털기]에 맞춘다. 더 왼쪽에서 시작하면 되돌리기 알림 옆으로 삐져나온다
        place === "room" ? "mb-0.5 rounded-sm bg-white/80 px-2 leading-7" : "leading-8",
      )}
      style={{ bottom: "calc(143px + env(safe-area-inset-bottom, 0px))" }}
    >
      냉장 <b className={cold}>{counts.fridge}</b> · 냉동 <b className={cold}>{counts.freezer}</b> ·{" "}
      {place === "fridge" ? (
        <Link
          href={PATHS.room}
          // 보이는 높이는 32px이지만 누르는 곳은 위로만 12px 넓힌다. 아래 [냉장고 털기]와 8px 떨어지게 한다
          className="relative inline-flex items-center rounded-sm outline-none after:absolute after:-inset-x-1 after:-top-3 after:bottom-0 focus-visible:ring-3 focus-visible:ring-ring/50 active:opacity-70"
        >
          실온&nbsp;<b>{counts.room}</b>
          <ChevronRight aria-hidden className="-mr-1 size-3.5" strokeWidth={2.2} />
        </Link>
      ) : (
        <>
          실온 <b className="text-scene-count">{counts.room}</b>
        </>
      )}{" "}
      · 임박 <b>{expiring}</b>
    </p>
  );
}

// 이 화면에 놓을 재료가 없을 때. 냉장·냉동이 비어도 실온 재료가 있으면 실온 칸으로 가는 버튼을 준다 (시안 02-3)
function SceneEmpty({ place, roomNames }: { place: ScenePlace; roomNames: string[] }) {
  if (place === "room") return <EmptyMessage title="실온 재료 없음" />;
  if (roomNames.length === 0) return <EmptyMessage title="텅 빈 냉장고" />;
  const photos = [...new Set(roomNames)].flatMap((name) => getIngredientPhoto(name) ?? []).slice(0, 3);
  return (
    <EmptyMessage title="냉장고는 비어 있음">
      <Link href={PATHS.room} className={cn(buttonVariants({ variant: "sub", size: "cta" }), "h-11 gap-1.5 px-3")}>
        {photos.length > 0 && (
          <span aria-hidden className="flex -space-x-2">
            {photos.map((src) => (
              <Image
                key={src}
                src={src}
                alt=""
                width={132}
                height={132}
                // 이미 작게 줄여 둔 파일이라 서버에서 다시 줄이지 않는다
                unoptimized
                className="size-6.5 object-contain"
              />
            ))}
          </span>
        )}
        실온 재료 보기
        <ChevronRight aria-hidden className="size-4 text-ink-sub" />
      </Link>
    </EmptyMessage>
  );
}

function EmptyMessage({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="absolute inset-x-0 flex flex-col items-center gap-4" style={{ top: sy(400) }}>
      <p className="text-[22px] font-extrabold">{title}</p>
      {children}
    </div>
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
