"use client";

import { useEffect, useState, useTransition } from "react";
import { restoreInventoryItem } from "@/lib/inventory-status-actions";
import {
  clearPendingUndo,
  markUndoShown,
  UNDO_STALE_MS,
  UNDO_VISIBLE_MS,
  usePendingUndo,
} from "@/lib/undo-store";

const STATUS_LABELS = { consumed: "다 먹음", discarded: "버림" } as const;

/**
 * 냉장고 목록 아래의 되돌리기 알림. 상세 화면에서 다 먹음·버림을 누르고 돌아오면 5초 동안 보인다.
 * 탭 바 바로 위, 오른쪽 + 버튼과 같은 줄에 둔다. + 버튼을 가리지 않게 오른쪽을 비운다.
 * [되돌리기]를 누르면 재료가 있음으로 돌아오고, 목록이 다시 그려져 원래 자리(정렬 순서)에 나타난다.
 */
export function UndoToast() {
  const pending = usePendingUndo();
  const [restoring, startTransition] = useTransition();
  const [failedKey, setFailedKey] = useState<number | null>(null);

  // 알림이 처음 뜬 때부터 5초를 센다. 목록으로 돌아오는 시간(새로고침이 끼면 몇 초)은 세지 않는다.
  // 처리하고 15초가 지나도록 목록이 뜨지 않았으면 지난 알림이라 버린다.
  // 되돌리는 중이면 끝날 때까지 닫지 않는다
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
  const failed = failedKey === pending.key;

  function restore() {
    if (!pending) return;
    const { inventoryId, status, key } = pending;
    startTransition(async () => {
      const result = await restoreInventoryItem(inventoryId, status);
      if (result.ok) clearPendingUndo(key);
      else setFailedKey(key);
    });
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-20 mx-auto w-full max-w-[480px]">
      <div
        role="status"
        className="pointer-events-auto mr-20 ml-4 flex h-14 items-center justify-between gap-3 rounded-lg bg-foreground pr-2 pl-4 text-background shadow-lg"
      >
        <p className="min-w-0 truncate">
          {failed ? "되돌리기 실패" : `${pending.name} ${STATUS_LABELS[pending.status]}`}
        </p>
        <button
          type="button"
          onClick={restore}
          disabled={restoring}
          className="flex h-11 shrink-0 items-center rounded-md px-3 font-semibold active:bg-background/20 disabled:opacity-60"
        >
          {failed ? "다시 시도" : "되돌리기"}
        </button>
      </div>
    </div>
  );
}
