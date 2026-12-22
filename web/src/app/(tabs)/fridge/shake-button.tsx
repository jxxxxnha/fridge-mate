"use client";

import { Suspense, use, useEffect, useRef } from "react";
import Link from "next/link";
import { cn } from "cn";
import { buttonVariants } from "@/components/ui/button";
import { sy } from "./scene-units";

/** 완료 창의 [요리하러 가기]가 갈 곳과 그 목록의 레시피 수 (page.tsx의 findRecipes) */
export type RecipeLinkInfo = { href: string; count: number };

// 냉장고 안 장면의 [냉장고 털기]와 털기 완료 창 (DESIGN-4 시안 02). 재료가 떨어지는 움직임은 DESIGN-5에서 붙인다.
// 완료 창: 임박 재료 수, [요리하러 가기 · 레시피 N개](→ 추천 목록), [닫기](→ 선반으로 돌아감).
// 레시피 수는 추천 계산이 끝나야 알아서 recipes(Promise)로 늦게 받는다. 받기 전에는 수 없이 임박 재료로 거른 목록(filteredHref)으로 간다
export function ShakeButton({
  disabled,
  urgentCount,
  filteredHref,
  recipes,
}: {
  /** 장면에 놓인 재료가 없으면 누를 수 없다 */
  disabled: boolean;
  urgentCount: number;
  filteredHref: string;
  recipes: Promise<RecipeLinkInfo | null>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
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
        onClick={() => dialog.current?.showModal()}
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
          <Suspense fallback={<CookLink href={filteredHref} count={null} onClick={close} />}>
            <ResolvedCookLink recipes={recipes} fallbackHref={filteredHref} onClick={close} />
          </Suspense>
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
