"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { addToShoppingList, type ShoppingListResult } from "@/lib/shopping-list-actions";
import { showAddedNotice } from "@/lib/shopping-notice-store";
import { SHOPPING_ORIGINS, shoppingRecipesPath, type ShoppingOrigin } from "@/lib/shopping-path";

// 탭 바 바로 위에 붙은 [장보기 목록에 ○○ 추가]. 담으면 장보기에 들어오기 전 화면으로 돌아가고, 거기서 알림을 띄운다
export function AddButton({
  ingredientId,
  name,
  from,
  listed,
}: {
  ingredientId: number;
  name: string;
  from: ShoppingOrigin;
  listed: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [failure, setFailure] = useState<{ message: string; needsLogin: boolean } | null>(null);

  function add() {
    startTransition(async () => {
      let result: ShoppingListResult;
      try {
        result = await addToShoppingList([ingredientId]);
      } catch (error) {
        // 서버에 닿지 못함 (인터넷 끊김 등). 그대로 두면 화면 전체가 오류 화면으로 바뀐다
        console.error("장보기 담기: 요청 실패", error);
        result = { ok: false, message: "담기 실패" };
      }
      if (!result.ok) {
        setFailure({ message: result.message, needsLogin: result.needsLogin === true });
        return;
      }
      setFailure(null);
      showAddedNotice({ ingredientId, name, from });
      router.replace(SHOPPING_ORIGINS[from]);
    });
  }

  return (
    <div className="fixed inset-x-0 bottom-[calc(65px+env(safe-area-inset-bottom))] z-10 mx-auto w-full max-w-[480px] bg-screen px-4 pt-2 pb-3">
      {failure && (
        <p role="alert" className="pb-2 text-warn">
          {failure.message}
        </p>
      )}
      {failure?.needsLogin ? (
        <Button
          type="button"
          variant="main"
          size="cta"
          onClick={() => router.push(`/login?${new URLSearchParams({ next: shoppingRecipesPath(ingredientId, from) })}`)}
          className="h-13 w-full"
        >
          로그인
        </Button>
      ) : (
        <Button
          type="button"
          variant="main"
          size="cta"
          disabled={listed || pending}
          onClick={add}
          className="h-auto min-h-13 w-full py-2 break-keep whitespace-normal"
        >
          {listed ? "장보기 목록에 있음" : `장보기 목록에 ${name} 추가`}
        </Button>
      )}
    </div>
  );
}
