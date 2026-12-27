"use client";

import { useEffect, useOptimistic, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Search, X } from "lucide-react";
import { NoticeBar, NoticeButton } from "@/components/notice-bar";
import type { ShoppingListItem } from "@/lib/shopping-list";
import { addToShoppingList, removeFromShoppingList, type ShoppingListResult } from "@/lib/shopping-list-actions";
import { shoppingPath, shoppingSearchPath, type ShoppingOrigin } from "@/lib/shopping-path";
import { UNDO_VISIBLE_MS } from "@/lib/undo-store";
import { Photo } from "./shopping-screen";

type NoticeState =
  | { kind: "removed"; item: ShoppingListItem }
  | { kind: "failed"; message: string; needsLogin: boolean; retry: () => void };

// 02-5 위쪽의 장보기 목록. 담은 순서대로 두 줄로 놓는다. [✕]로 빼면 5초 동안 되돌릴 수 있다
export function ShoppingList({ items, from }: { items: ShoppingListItem[]; from: ShoppingOrigin }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<NoticeState | null>(null);
  // 누르자마자 화면에서 뺀다. 저장하지 못하면 서버의 목록대로 다시 나타난다
  const [shown, hide] = useOptimistic(items, (current, id: number) => current.filter((item) => item.ingredientId !== id));

  useEffect(() => {
    if (!notice || pending) return;
    const timer = setTimeout(() => setNotice(null), UNDO_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [notice, pending]);

  async function run(action: () => Promise<ShoppingListResult>, message: string, retry: () => void) {
    let result: ShoppingListResult;
    try {
      result = await action();
    } catch (error) {
      // 서버에 닿지 못함 (인터넷 끊김 등). 그대로 두면 화면 전체가 오류 화면으로 바뀐다
      console.error("장보기 목록: 요청 실패", error);
      result = { ok: false, message };
    }
    if (result.ok) return true;
    setNotice({ kind: "failed", message: result.message, needsLogin: result.needsLogin === true, retry });
    return false;
  }

  function remove(item: ShoppingListItem) {
    startTransition(async () => {
      hide(item.ingredientId);
      if (await run(() => removeFromShoppingList(item.ingredientId), "빼기 실패", () => remove(item))) {
        setNotice({ kind: "removed", item });
      }
    });
  }

  function restore(item: ShoppingListItem) {
    startTransition(async () => {
      if (await run(() => addToShoppingList([item.ingredientId], item.addedAt), "되돌리기 실패", () => restore(item))) {
        setNotice(null);
      }
    });
  }

  return (
    <section aria-labelledby="shopping-list-heading">
      <h2 id="shopping-list-heading" className="flex items-baseline gap-1.5 text-[17px] font-extrabold">
        장보기 목록
        {shown.length > 0 && <span className="text-xs font-medium text-ink-muted tabular-nums">{shown.length}개</span>}
      </h2>
      <Link
        href={shoppingSearchPath(from)}
        className="mt-2.5 flex h-11 items-center gap-2.5 rounded-sm border border-line-strong bg-background px-3 font-medium text-ink-muted outline-none focus-visible:border-main focus-visible:ring-[0.5px] focus-visible:ring-main active:bg-muted"
      >
        <Search aria-hidden className="size-5 text-ink-sub" strokeWidth={1.8} />
        재료 검색해서 담기
      </Link>
      {shown.length === 0 ? (
        <p className="mt-3 text-ink-sub">담은 재료 없음</p>
      ) : (
        <ul className="mt-1 grid grid-cols-2 gap-x-5">
          {shown.map((item) => (
            <li key={item.ingredientId} className="flex min-h-13 items-center gap-2.5 border-b border-line">
              <Photo name={item.name} size={30} />
              <span className="min-w-0 flex-1 text-[15px] font-bold break-words break-keep">{item.name}</span>
              <button
                type="button"
                aria-label={`${item.name} 빼기`}
                onClick={() => remove(item)}
                className="flex h-11 w-9 shrink-0 items-center justify-center rounded-sm text-ink-muted active:bg-muted"
              >
                <X aria-hidden className="size-3.5" strokeWidth={2.4} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {notice && (
        <NoticeBar
          className="bottom-[calc(5rem+env(safe-area-inset-bottom))]"
          title={notice.kind === "removed" ? `장보기 목록에서 ${notice.item.name} 뺌` : notice.message}
          action={
            notice.kind === "removed" ? (
              <NoticeButton onClick={() => restore(notice.item)} disabled={pending}>
                되돌리기
              </NoticeButton>
            ) : notice.needsLogin ? (
              <NoticeButton onClick={() => router.push(`/login?${new URLSearchParams({ next: shoppingPath(from) })}`)}>
                로그인
              </NoticeButton>
            ) : (
              <NoticeButton onClick={notice.retry} disabled={pending}>
                다시 시도
              </NoticeButton>
            )
          }
        />
      )}
    </section>
  );
}
