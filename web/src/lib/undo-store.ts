// 방금 다 먹음·버림 처리한 재료 하나를 기억해 둔다 (FRIDGE-3).
// 상세 화면에서 처리하고 목록으로 돌아가면, 목록 아래의 되돌리기 알림(UndoToast)이 이 값을 읽는다.
//
// 이 탭의 sessionStorage에도 적어 둔다. 주소를 쳐서 상세에 들어온 뒤 뒤로 가면
// 브라우저가 이전 화면을 새로 불러와서(페이지 새로고침) 메모리에 든 값이 사라지기 때문이다.
// sessionStorage는 탭을 닫으면 지워지고 다른 탭과 나누지 않는다.

import { useSyncExternalStore } from "react";
import type { FinishStatus } from "@/lib/inventory-status-actions";

export type PendingUndo = {
  inventoryId: number;
  name: string;
  status: FinishStatus;
  /** 처리한 시각(ms). 처리할 때마다 바뀌어서, 같은 재료를 다시 처리해도 새 알림으로 본다 */
  key: number;
  /** 알림이 처음 화면에 뜬 시각(ms). 아직 안 떴으면 null. 여기서부터 5초를 센다 */
  shownAt: number | null;
};

const STORAGE_KEY = "fridge-mate:pending-undo";
/** 알림이 떠 있는 시간 (FRIDGE-3 이슈: 5초) */
export const UNDO_VISIBLE_MS = 5000;
/** 처리하고 이 시간 안에 목록이 뜨지 않으면 알림을 버린다. 한참 뒤 목록을 열었을 때 지난 알림이 뜨지 않게 한다 */
export const UNDO_STALE_MS = 15000;

function isExpired(value: PendingUndo, now: number): boolean {
  return value.shownAt === null
    ? now - value.key > UNDO_STALE_MS
    : now - value.shownAt > UNDO_VISIBLE_MS;
}

function load(): PendingUndo | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (
      typeof value !== "object" || value === null ||
      !("inventoryId" in value) || typeof value.inventoryId !== "number" ||
      !("name" in value) || typeof value.name !== "string" ||
      !("status" in value) || (value.status !== "consumed" && value.status !== "discarded") ||
      !("key" in value) || typeof value.key !== "number" ||
      !("shownAt" in value) || (value.shownAt !== null && typeof value.shownAt !== "number")
    ) {
      return null;
    }
    const pending = value as PendingUndo;
    return isExpired(pending, Date.now()) ? null : pending;
  } catch {
    // 저장소를 못 쓰는 브라우저(사생활 보호 모드 등)는 메모리에만 둔다
    return null;
  }
}

function save(value: PendingUndo | null) {
  try {
    if (value) window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    else window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // 위와 같다
  }
}

let pending: PendingUndo | null = load();
const listeners = new Set<() => void>();

function update(value: PendingUndo | null) {
  pending = value;
  save(value);
  for (const listener of listeners) listener();
}

export function setPendingUndo(value: Pick<PendingUndo, "inventoryId" | "name" | "status">) {
  update({ ...value, key: Date.now(), shownAt: null });
}

/** 알림이 처음 뜬 시각을 적는다. 이미 적었으면 그대로 둔다 (목록을 다시 그려도 5초가 다시 시작되지 않는다) */
export function markUndoShown(key: number) {
  if (pending?.key !== key || pending.shownAt !== null) return;
  update({ ...pending, shownAt: Date.now() });
}

/** 5초를 지금부터 다시 센다. 되돌리기에 실패했을 때 [다시 시도]를 누를 시간을 준다 */
export function restartUndoTimer(key: number) {
  if (pending?.key !== key) return;
  update({ ...pending, shownAt: Date.now() });
}

/** 알림을 닫는다. key를 주면 그 알림일 때만 닫는다 (그 사이 다른 재료를 처리했으면 그대로 둔다) */
export function clearPendingUndo(key?: number) {
  if (key !== undefined && pending?.key !== key) return;
  update(null);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePendingUndo(): PendingUndo | null {
  return useSyncExternalStore(
    subscribe,
    () => pending,
    // 서버에서 그릴 때는 늘 없다. 브라우저에서 다시 그릴 때 저장해 둔 값이 나타난다
    () => null,
  );
}
