"use client";

import { Suspense, use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { cn } from "cn";
import { buttonVariants } from "@/components/ui/button";
import { recipesPath } from "@/lib/recipes-path";
import { sy } from "./scene-units";

/** 완료 창의 [요리하러 가기]가 갈 곳과 그 목록의 레시피 수 (loadRecipes) */
export type RecipeLinkInfo = { href: string; count: number };

// 냉장고 안 장면의 [냉장고 털기]와 털기 완료 창 (DESIGN-4 시안 02). 재료가 떨어지는 움직임은 DESIGN-5에서 붙인다.
// 완료 창: 임박 재료 수, [요리하러 가기 · 레시피 N개](→ 추천 목록), [닫기](→ 선반으로 돌아감).
// 레시피 수는 [냉장고 털기]를 누를 때 읽는다. 추천 계산은 레시피 전체를 읽어서, 장면을 열 때마다 읽지 않는다.
// 다 읽기 전에는 수 없이 임박 재료로 거른 목록(filteredHref)으로 간다
export function ShakeButton({
  disabled,
  urgentCount,
  ingredientIds,
  filteredHref,
}: {
  /** 장면에 놓인 재료가 없으면 누를 수 없다 */
  disabled: boolean;
  urgentCount: number;
  /** 추천을 거를 재료 번호 (summarizeHome의 expiringIngredientIds). 비면 전체 추천이다 */
  ingredientIds: number[];
  filteredHref: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  // 누를 때마다 다시 읽는다. 다 먹음·등록으로 재료가 바뀌면 레시피 수도 바뀐다
  const [recipes, setRecipes] = useState<Promise<RecipeLinkInfo | null> | null>(null);
  const close = () => dialog.current?.close();

  // 다른 화면으로 가도 Next.js가 이 화면을 숨겨 두고 상태를 남긴다 (Activity). 돌아왔을 때 창이 떠 있지 않게 닫는다
  useEffect(() => {
    const element = dialog.current;
    return () => element?.close();
  }, []);

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setRecipes(loadRecipes(ingredientIds));
          dialog.current?.showModal();
        }}
        className={cn(
          buttonVariants({ variant: "main", size: "cta" }),
          "absolute right-[86px] left-5 z-10 h-13 shadow-main-raised disabled:opacity-40",
        )}
        style={{ bottom: "calc(83px + env(safe-area-inset-bottom, 0px))" }}
      >
        냉장고 털기
      </button>
      {/* 바깥(어두운 곳)을 누르거나 뒤로·Esc를 누르면 닫힌다 */}
      <dialog
        ref={dialog}
        aria-labelledby="shake-done-title"
        onClick={(event) => {
          if (event.target === event.currentTarget) close();
        }}
        className="inset-x-0 bottom-auto mx-auto w-[calc(min(100vw,480px)-56px)] max-w-none rounded-sm bg-card text-ink shadow-dialog backdrop:bg-scene-dim"
        style={{ top: sy(296) }}
      >
        <div className="flex flex-col gap-2.5 px-4.5 pt-5.5 pb-3">
          <h2 id="shake-done-title" className="text-center text-[21px] font-extrabold">
            냉장고 털기 완료
          </h2>
          <p className="mb-1 text-center text-sm font-semibold">
            {urgentCount > 0 ? (
              <>
                임박 재료 <b className="text-warn">{urgentCount}개</b>를 먼저 쓰는 레시피부터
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
