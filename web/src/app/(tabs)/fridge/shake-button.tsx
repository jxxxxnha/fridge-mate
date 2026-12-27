"use client";

import { Suspense, use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { cn } from "cn";
import { buttonVariants } from "@/components/ui/button";
import { recipesPath } from "@/lib/recipes-path";
import { sy } from "./scene-units";

/** 완료 창의 [요리하러 가기]가 갈 곳과 그 목록의 레시피 수 (loadRecipes) */
export type RecipeLinkInfo = { href: string; count: number };

/** 둘째 장 이후에서 털기를 누르면 첫 장으로 돌아가는 시간. 몇 장 뒤에 있든 같다 */
const RETURN_MS = 350;
/** 완료 창이 흐려지며 내려가는 시간 (globals.css의 .fm-dialog.is-closing) */
const DIALOG_CLOSE_MS = 450;

type Phase = "returning" | "pour" | "done" | "settle";

// 냉장고 안과 실온 칸 장면의 [냉장고 털기]와 털기 완료 창 (DESIGN-4 시안 02, 움직임은 DESIGN-5).
// 누르면: 아래 버튼 줄·장 표시 점·+ 버튼이 사라지고, 둘째 장 이후였으면 0.35초 동안 첫 장으로 돌아간 뒤
// 냉장고가 흔들리며 첫 장의 재료가 아래 칸부터 떨어진다 (pour). 다 떨어지면 어두워지며 완료 창이 뜨고
// 임박 재료만 그 위에서 "먼저 쓰기"로 빛나며 흔들린다 (done). 창을 닫으면 재료가 차례로 제자리에 튀어나온다 (settle).
// 단계는 장면 바깥 상자([data-fridge-scene])의 data-scene-phase로 알리고, 움직임은 globals.css의 fm-*가 맡는다.
// 완료 창: 임박 재료 수, [요리하러 가기 · 레시피 N개](→ 추천 목록), [닫기](→ 선반으로 돌아감).
// 레시피 수는 [냉장고 털기]를 누를 때 읽는다. 추천 계산은 레시피 전체를 읽어서, 장면을 열 때마다 읽지 않는다.
// 다 읽기 전에는 수 없이 임박 재료로 거른 목록(filteredHref)으로 간다
export function ShakeButton({
  disabled,
  urgentCount,
  ingredientIds,
  filteredHref,
  pourMs,
  settleMs,
}: {
  /** 장면에 놓인 재료가 없으면 누를 수 없다 */
  disabled: boolean;
  /** 이 화면(냉장고 안이나 실온 칸)의 임박 재료 수. 털고 나서 빛나는 재료와 같은 기준이다 */
  urgentCount: number;
  /** 추천을 거를 재료 번호 (summarizeHome의 expiringIngredientIds). 비면 전체 추천이다 */
  ingredientIds: number[];
  filteredHref: string;
  /** 누른 뒤 첫 장의 재료가 다 떨어질 때까지 (fridge-layout.ts의 pourTiming) */
  pourMs: number;
  /** 창을 닫은 뒤 재료가 다 제자리에 돌아올 때까지 */
  settleMs: number;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  // 진행 중인 기다림. 다른 화면으로 가거나 단계가 바뀌면 멈춘다
  const pending = useRef<{ timers: number[]; frame: number }>({ timers: [], frame: 0 });
  // 누를 때마다 다시 읽는다. 다 먹음·등록으로 재료가 바뀌면 레시피 수도 바뀐다
  const [recipes, setRecipes] = useState<Promise<RecipeLinkInfo | null> | null>(null);

  const scene = () => button.current?.closest<HTMLElement>("[data-fridge-scene]") ?? null;
  const setPhase = (phase: Phase | null) => {
    const element = scene();
    if (!element) return;
    if (phase) element.dataset.scenePhase = phase;
    else delete element.dataset.scenePhase;
  };
  const later = (run: () => void, ms: number) => {
    pending.current.timers.push(window.setTimeout(run, ms));
  };

  const pour = (still: boolean) => {
    const element = scene();
    // 방금 등록해서 튀어나온 재료는 한 번만 튀어나온다. 털고 돌아올 때 다시 튀어나오지 않게 표시를 지운다
    element?.querySelectorAll(".fm-new").forEach((item) => item.classList.remove("fm-new"));
    setPhase("pour");
    later(
      () => {
        setPhase("done");
        dialog.current?.showModal();
      },
      // 움직임 줄이기: 재료가 1ms 만에 떨어진 자리로 가고 바로 창이 뜬다
      still ? 20 : pourMs,
    );
  };

  const start = () => {
    const element = scene();
    // 털기가 끝나 제자리로 돌아올 때까지는 다시 누를 수 없다 (두 번 누름 포함)
    if (!element || element.dataset.scenePhase) return;
    // 레시피 수는 누를 때 읽기 시작한다. 재료가 떨어지는 동안 읽어서 창이 뜰 때는 보통 수가 나와 있다
    setRecipes(loadRecipes(ingredientIds));
    const scroller = element.querySelector<HTMLElement>("[data-scene-scroller]");
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!scroller || scroller.scrollLeft < 1) return pour(still);
    if (still) {
      scroller.scrollLeft = 0;
      return pour(still);
    }
    // 둘째 장 이후: 첫 장으로 미끄러지듯 돌아간 뒤 바로 턴다. 몇 장 뒤에 있든 같은 시간이다
    setPhase("returning");
    const from = scroller.scrollLeft;
    const begin = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - begin) / RETURN_MS);
      scroller.scrollLeft = from * (1 - t) ** 3;
      if (t < 1) pending.current.frame = requestAnimationFrame(step);
      else pour(false);
    };
    pending.current.frame = requestAnimationFrame(step);
  };

  // [닫기], 바깥 누름, [요리하러 가기]: 재료를 제자리로 돌려보내며 창을 흐리게 내린 뒤 닫는다
  const close = () => {
    const element = dialog.current;
    if (!element?.open || element.classList.contains("is-closing")) return;
    settle();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return element.close();
    element.classList.add("is-closing");
    later(() => element.close(), DIALOG_CLOSE_MS);
  };

  // 재료가 차례로 제자리에 튀어나온 뒤 처음 상태로 돌아간다
  const settle = () => {
    if (scene()?.dataset.scenePhase !== "done") return;
    setPhase("settle");
    later(() => setPhase(null), window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : settleMs);
  };

  // 다른 화면으로 가도 Next.js가 이 화면을 숨겨 두고 상태를 남긴다 (Activity).
  // 돌아왔을 때 창이 떠 있거나 재료가 떨어진 채이지 않게, 숨길 때 모두 처음 상태로 되돌린다
  useEffect(() => {
    const element = dialog.current;
    const root = button.current?.closest<HTMLElement>("[data-fridge-scene]");
    const timers = pending;
    return () => {
      timers.current.timers.forEach((timer) => window.clearTimeout(timer));
      cancelAnimationFrame(timers.current.frame);
      timers.current = { timers: [], frame: 0 };
      element?.close();
      element?.classList.remove("is-closing");
      if (root) delete root.dataset.scenePhase;
    };
  }, []);

  return (
    <>
      <button
        ref={button}
        type="button"
        disabled={disabled}
        onClick={start}
        className={cn(
          buttonVariants({ variant: "main", size: "cta" }),
          "fm-hide-on-pour absolute right-[86px] left-5 z-10 h-13 shadow-main-raised disabled:opacity-40",
        )}
        style={{ bottom: "calc(83px + env(safe-area-inset-bottom, 0px))" }}
      >
        냉장고 털기
      </button>
      {/* 바깥(어두운 곳)을 누르거나 뒤로·Esc를 누르면 닫힌다. 어둡게 하는 것은 창 뒤가 아니라 장면의 fm-dim이다 (임박 재료를 그 위에 올리려고) */}
      <dialog
        ref={dialog}
        aria-labelledby="shake-done-title"
        onClick={(event) => {
          if (event.target === event.currentTarget) close();
        }}
        // 뒤로·Esc로 닫혀도 재료를 제자리로 돌려보낸다
        onClose={(event) => {
          event.currentTarget.classList.remove("is-closing");
          settle();
        }}
        className="fm-dialog inset-x-0 bottom-auto mx-auto w-[calc(min(100vw,480px)-56px)] max-w-none rounded-sm bg-card text-ink shadow-dialog backdrop:bg-transparent"
        style={{ top: sy(296) }}
      >
        <div className="flex flex-col gap-2.5 px-4.5 pt-5.5 pb-3">
          <h2 id="shake-done-title" className="text-center text-[21px] font-extrabold">
            냉장고 털기 완료
          </h2>
          <p className="mb-1 text-center text-sm font-semibold">
            {urgentCount > 0 ? (
              <>
                임박 재료 <b className="text-warn">{urgentCount}개</b>를 먼저 쓰는 레시피 확인
              </>
            ) : (
              "임박 재료 없음"
            )}
          </p>
          {recipes ? (
            <Suspense fallback={<CookLink href={filteredHref} count={null} onClick={close} />}>
              <ResolvedCookLink recipes={recipes} fallbackHref={filteredHref} onClick={close} />
            </Suspense>
          ) : (
            <CookLink href={filteredHref} count={null} onClick={close} />
          )}
          <button
            type="button"
            onClick={close}
            className={cn(buttonVariants({ variant: "sub", size: "cta" }), "h-11")}
          >
            닫기
          </button>
        </div>
      </dialog>
    </>
  );
}

function ResolvedCookLink({
  recipes,
  fallbackHref,
  onClick,
}: {
  recipes: Promise<RecipeLinkInfo | null>;
  fallbackHref: string;
  onClick: () => void;
}) {
  const info = use(recipes);
  return <CookLink href={info?.href ?? fallbackHref} count={info?.count ?? null} onClick={onClick} />;
}

function CookLink({ href, count, onClick }: { href: string; count: number | null; onClick: () => void }) {
  return (
    <Link
      href={href}
      onClick={onClick}
      className={cn(buttonVariants({ variant: "main", size: "cta" }), "h-14 gap-2 text-[17px] shadow-cook")}
    >
      요리하러 가기
      {/* 맞는 레시피가 없으면 수를 쓰지 않는다. 추천 목록이 "맞는 레시피 없음"을 보여 준다 */}
      {count !== null && count > 0 && <span className="text-[13px] font-medium opacity-90">· 레시피 {count}개</span>}
    </Link>
  );
}

/**
 * 털기 완료 창의 [요리하러 가기]가 갈 곳과 레시피 수. 추천 목록(RECIPE-3)과 같은 계산(/api/recipes/recommend)이다.
 * 임박 재료로 거른 추천이 있으면 그 목록, 없으면 전체 추천이다 (홈 폴라로이드와 같은 기준).
 * 읽지 못하면 null이다 (인터넷 끊김, 로그인 풀림). 창은 레시피 수 없이 거른 목록으로 보낸다
 */
async function loadRecipes(ingredientIds: readonly number[]): Promise<RecipeLinkInfo | null> {
  try {
    if (ingredientIds.length > 0) {
      const count = await countRecipes(ingredientIds);
      if (count === null) return null;
      if (count > 0) return { href: recipesPath({ ingredientIds }), count };
    }
    const count = await countRecipes([]);
    return count === null ? null : { href: recipesPath(), count };
  } catch (error) {
    console.error("냉장고 털기: 추천 조회 실패", error);
    return null;
  }
}

async function countRecipes(ingredientIds: readonly number[]): Promise<number | null> {
  const query = ingredientIds.length > 0 ? `?ingredients=${ingredientIds.join(",")}` : "";
  const response = await fetch(`/api/recipes/recommend${query}`, { cache: "no-store" });
  if (!response.ok) return null;
  const body: { recipes?: unknown } = await response.json();
  return Array.isArray(body.recipes) ? body.recipes.length : null;
}
