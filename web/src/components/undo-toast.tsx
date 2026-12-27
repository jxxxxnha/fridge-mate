"use client";

import { useEffect, useState, useTransition } from "react";
import { cn } from "cn";
import { useRouter } from "next/navigation";
import { restoreInventoryItem } from "@/lib/inventory-status-actions";
import {
  clearPendingUndo,
  markUndoShown,
  restartUndoTimer,
  UNDO_STALE_MS,
  UNDO_VISIBLE_MS,
  usePendingUndo,
} from "@/lib/undo-store";

const STATUS_LABELS = { consumed: "다 먹음", discarded: "버림" } as const;

/**
 * 냉장고 안과 실온 칸에서 알림을 띄우는 높이. 장면의 개수 줄과 같은 바닥이다 (fridge/scene-items.tsx: [냉장고 털기] 위 8px).
 * 알림 꺼짐 안내(push-prompt.tsx)도 같은 자리에 띄운다
 */
export const TOAST_ABOVE_SHAKE = "bottom-[calc(143px+env(safe-area-inset-bottom))]";

/**
 * 되돌리기에 실패한 알림과 이유. 로그인이 풀렸으면 [다시 시도] 대신 [로그인]을 준다.
 * 다른 곳에서 상태가 바뀌어 되돌릴 수 없으면(notFound) 버튼 없이 이유만 보이고 5초 뒤 닫힌다
 */
type RestoreFailure = { key: number; message: string; needsLogin: boolean; notFound: boolean };

/**
 * 냉장고 목록과 홈 아래의 되돌리기 알림. 상세 화면에서 다 먹음·버림을 누르고 돌아오면 5초 동안 보인다.
 * 탭 바 바로 위, 오른쪽 + 버튼과 같은 줄에 둔다. + 버튼을 가리지 않게 오른쪽을 비운다.
 * 냉장고 안과 실온 칸(aboveShake)은 그 줄에 [냉장고 털기]가 있어서, 털기 바로 위 개수 줄 자리에 띄운다 (5초 동안 개수 줄을 가린다).
 * 양옆은 아래 줄의 [냉장고 털기] 왼쪽 끝, + 버튼 오른쪽 끝에 맞춘다.
 * [되돌리기]를 누르면 재료가 있음으로 돌아오고, 목록이 다시 그려져 원래 자리(정렬 순서)에 나타난다.
 */
export function UndoToast({ aboveShake = false }: { aboveShake?: boolean }) {
  const router = useRouter();
  const pending = usePendingUndo();
  const [restoring, startTransition] = useTransition();
  const [failure, setFailure] = useState<RestoreFailure | null>(null);

  // 알림이 처음 뜬 때부터 5초를 센다. 목록으로 돌아오는 시간(새로고침이 끼면 몇 초)은 세지 않는다.
  // 처리하고 15초가 지나도록 목록이 뜨지 않았으면 지난 알림이라 버린다.
  // 되돌리는 중이면 끝날 때까지 닫지 않는다. 실패하면 그때부터 5초를 다시 센다 (restore)
  useEffect(() => {
    if (!pending || restoring) return;
    const { key, shownAt } = pending;
    if (shownAt === null) {
      if (Date.now() - key > UNDO_STALE_MS) clearPendingUndo(key);
      else markUndoShown(key);
      return;
    }
    const remaining = shownAt + UNDO_VISIBLE_MS - Date.now();
    const timer = setTimeout(() => clearPendingUndo(key), Math.max(0, remaining));
    return () => clearTimeout(timer);
  }, [pending, restoring]);

  if (!pending) return null;
  const failed = failure !== null && failure.key === pending.key ? failure : null;

  function restore() {
    if (!pending) return;
    const { inventoryId, status, key } = pending;
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof restoreInventoryItem>>;
      try {
        result = await restoreInventoryItem(inventoryId, status);
      } catch (error) {
        // 서버에 닿지 못함 (인터넷 끊김 등). 그대로 두면 화면 전체가 오류 화면으로 바뀐다
        console.error("재료 되돌리기: 요청 실패", error);
        result = { ok: false, message: "되돌리기 실패" };
      }
      if (result.ok) {
        clearPendingUndo(key);
        return;
      }
      setFailure({
        key,
        message: result.message,
        needsLogin: result.needsLogin === true,
        notFound: result.notFound === true,
      });
      // 처음 뜬 때부터 세면 실패 알림이 뜨자마자 닫힐 수 있다 (4초에 눌러 2초 걸려 실패)
      restartUndoTimer(key);
    });
  }

  // 로그인하면 지금 보던 탭으로 돌아온다
  function goToLogin() {
    const next = `${window.location.pathname}${window.location.search}`;
    router.push(`/login?${new URLSearchParams({ next })}`);
  }

  return (
    <div
      className={cn(
        "pointer-events-none fixed inset-x-0 z-20 mx-auto w-full max-w-[480px]",
        aboveShake ? TOAST_ABOVE_SHAKE : "bottom-[calc(5rem+env(safe-area-inset-bottom))]",
      )}
    >
      <div
        role="status"
        className={cn(
          "pointer-events-auto flex h-14 items-center justify-between gap-3 rounded-sm bg-ink pr-2 pl-4 text-background shadow-lg",
          aboveShake ? "mr-4 ml-5" : "mr-20 ml-4",
        )}
      >
        <p className="min-w-0 truncate">
          {failed ? failed.message : `${pending.name} ${STATUS_LABELS[pending.status]}`}
        </p>
        {!failed?.notFound && (
          <button
            type="button"
            onClick={failed?.needsLogin ? goToLogin : restore}
            disabled={restoring}
            className="flex h-11 shrink-0 items-center rounded-sm px-3 font-semibold text-main-tint active:bg-background/20 disabled:opacity-60"
          >
            {failed?.needsLogin ? "로그인" : failed ? "다시 시도" : "되돌리기"}
          </button>
        )}
      </div>
    </div>
  );
}
