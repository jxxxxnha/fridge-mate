"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Check } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { NoticeBar, NoticeButton } from "@/components/notice-bar";
import { removeFromShoppingList, type ShoppingListResult } from "@/lib/shopping-list-actions";
import { clearAddedNotice, useAddedNotice } from "@/lib/shopping-notice-store";
import { SHOPPING_ORIGINS, shoppingRecipesPath } from "@/lib/shopping-path";
import { UNDO_STALE_MS, UNDO_VISIBLE_MS } from "@/lib/undo-store";

// 장보기 목록에 담고 들어오기 전 화면으로 돌아왔을 때 뜨는 알림 (시안 v7 ShopAdded). 5초 뒤 닫힌다.
// [되돌리기]를 누르면 목록에서 빼고 그 재료의 요리 목록(02-6)으로 돌아간다.
// 냉장고 화면에서는 [냉장고 털기]와 + 버튼 위에, 홈에서는 [냉장고 열기](home/open-fridge-button.tsx) 위에 띄운다
export function ShoppingAddedNotice() {
  const pathname = usePathname();
  const router = useRouter();
  const notice = useAddedNotice();
  const [undoing, startTransition] = useTransition();
  const [failure, setFailure] = useState<{ key: number; needsLogin: boolean } | null>(null);
  const shownKey = useRef<number | null>(null);
  const failed = failure !== null && failure.key === notice?.key ? failure : null;
  const visible = notice !== null && pathname === SHOPPING_ORIGINS[notice.from];

  useEffect(() => {
    if (!notice || undoing) return;
    if (visible) shownKey.current = notice.key;
    else if (shownKey.current === notice.key) {
      // 알림을 본 뒤 다른 화면으로 갔다. 돌아왔을 때 지난 알림이 다시 뜨지 않게 닫는다
      clearAddedNotice(notice.key);
      return;
    }
    const timer = setTimeout(() => clearAddedNotice(notice.key), visible ? UNDO_VISIBLE_MS : UNDO_STALE_MS);
    return () => clearTimeout(timer);
  }, [notice, visible, undoing, failed]);

  if (!notice || !visible) return null;

  function undo() {
    if (!notice) return;
    const { ingredientId, from, key } = notice;
    startTransition(async () => {
      let result: ShoppingListResult;
      try {
        result = await removeFromShoppingList(ingredientId);
      } catch (error) {
        // 서버에 닿지 못함 (인터넷 끊김 등). 그대로 두면 화면 전체가 오류 화면으로 바뀐다
        console.error("장보기 담기 되돌리기: 요청 실패", error);
        result = { ok: false, message: "빼기 실패" };
      }
      if (!result.ok) {
        setFailure({ key, needsLogin: result.needsLogin === true });
        return;
      }
      clearAddedNotice(key);
      router.push(shoppingRecipesPath(ingredientId, from));
    });
  }

  return (
    <NoticeBar
      className={
        notice.from === "home"
          ? "bottom-[calc(149px+clamp(0px,100dvh-700px,100px)+env(safe-area-inset-bottom))]"
          : "bottom-[calc(178px+env(safe-area-inset-bottom))]"
      }
      icon={!failed && <Check aria-hidden className="size-5 shrink-0 text-main-tint" strokeWidth={2.5} />}
      title={failed ? (failed.needsLogin ? "로그인 필요" : "되돌리기 실패") : `장보기 목록에 ${notice.name} 추가`}
      detail={failed || notice.from === "home" ? undefined : "홈 화면 포스트잇에서 확인"}
      action={
        failed?.needsLogin ? (
          <NoticeButton onClick={() => router.push(`/login?${new URLSearchParams({ next: pathname })}`)}>로그인</NoticeButton>
        ) : (
          <NoticeButton onClick={undo} disabled={undoing}>
            {failed ? "다시 시도" : "되돌리기"}
          </NoticeButton>
        )
      }
    />
  );
}
