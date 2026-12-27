// 방금 장보기 목록에 담은 재료 하나 (시안 v7 ShopAdded).
// 02-6에서 담으면 들어오기 전 화면으로 돌아가고, 그 화면의 알림(shopping-added-notice.tsx)이 이 값을 읽는다.
// 화면은 새로고침 없이 바뀌므로 메모리에만 둔다.

import { useSyncExternalStore } from "react";
import type { ShoppingOrigin } from "@/lib/shopping-path";

export type AddedNotice = {
  ingredientId: number;
  name: string;
  from: ShoppingOrigin;
  /** 담은 시각(ms). 같은 재료를 다시 담아도 새 알림으로 본다 */
  key: number;
};

let added: AddedNotice | null = null;
const listeners = new Set<() => void>();

function update(value: AddedNotice | null) {
  added = value;
  for (const listener of listeners) listener();
}

export function showAddedNotice(value: Omit<AddedNotice, "key">) {
  update({ ...value, key: Date.now() });
}

/** 그 알림일 때만 닫는다. 그 사이 다른 재료를 담았으면 그대로 둔다 */
export function clearAddedNotice(key: number) {
  if (added?.key === key) update(null);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAddedNotice(): AddedNotice | null {
  return useSyncExternalStore(subscribe, () => added, () => null);
}
