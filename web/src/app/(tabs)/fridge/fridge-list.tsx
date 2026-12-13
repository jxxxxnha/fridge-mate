"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { IngredientCard } from "@/components/ingredient/ingredient-card";
import { isStorageType, type StorageType } from "@/lib/expiry";
import { STORAGE_TYPE_LABELS } from "@/lib/review-draft";
import { cn } from "@/lib/utils";

export type FridgeItem = {
  id: number;
  name: string;
  quantity: number;
  unit: string;
  expiresAt: string | null;
  expiresSource: string | null;
  storageType: string;
  noExpiry: boolean;
};

type Tab = "all" | StorageType;

const TABS: { value: Tab; label: string }[] = [
  { value: "all", label: "전체" },
  { value: "fridge", label: STORAGE_TYPE_LABELS.fridge },
  { value: "freezer", label: STORAGE_TYPE_LABELS.freezer },
  { value: "room", label: STORAGE_TYPE_LABELS.room },
];

// 고른 탭은 주소(?tab=freezer)에 남긴다. 상세에 갔다가 뒤로 와도 그 탭이 그대로 있다.
// 탭을 바꿀 때 서버에 다시 묻지 않고 이미 받은 목록을 화면에서 거른다.
// 서버가 정렬해서 주므로 거른 뒤에도 순서가 그대로다.
export function FridgeList({ items, today }: { items: FridgeItem[]; today: string }) {
  const searchParams = useSearchParams();
  const param = searchParams.get("tab");
  const tab: Tab = param !== null && isStorageType(param) ? param : "all";

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center gap-4 px-4 py-16">
        <p role="status" className="text-muted-foreground">
          등록된 재료 없음
        </p>
        {/* 오른쪽 아래 + 버튼이 주 버튼이라 이 버튼은 테두리만 둔다 */}
        <Link
          href="/add"
          className="flex h-11 items-center rounded-lg border border-border px-4 text-base active:bg-muted"
        >
          재료 등록
        </Link>
      </div>
    );
  }

  const counts: Record<Tab, number> = { all: items.length, fridge: 0, freezer: 0, room: 0 };
  for (const item of items) {
    if (isStorageType(item.storageType)) counts[item.storageType] += 1;
  }
  const visible = tab === "all" ? items : items.filter((item) => item.storageType === tab);

  function selectTab(next: Tab) {
    const params = new URLSearchParams(window.location.search);
    if (next === "all") params.delete("tab");
    else params.set("tab", next);
    const query = params.toString();
    // 탭마다 방문 기록을 쌓지 않는다. 뒤로 가기는 냉장고 이전 화면으로 간다
    window.history.replaceState(null, "", query ? `?${query}` : window.location.pathname);
  }

  return (
    <>
      <div role="group" aria-label="보관 위치" className="flex border-b border-border px-2">
        {TABS.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            aria-pressed={tab === value}
            onClick={() => selectTab(value)}
            className={cn(
              "-mb-px flex h-11 flex-1 items-center justify-center gap-1 border-b-2 text-base active:bg-muted",
              tab === value
                ? "border-foreground font-semibold text-foreground"
                : "border-transparent text-muted-foreground",
            )}
          >
            {label}
            <span className="font-normal text-muted-foreground tabular-nums">{counts[value]}</span>
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <p role="status" className="px-4 py-16 text-center text-muted-foreground">
          등록된 재료 없음
        </p>
      ) : (
        <ul className="flex flex-col gap-2 p-4">
          {visible.map((item) => (
            <li key={item.id}>
              {/* 재료 상세(FRIDGE-2)로 간다. 고르던 탭은 주소(?tab=)에 남아 뒤로 오면 그대로다 */}
              <Link href={`/fridge/${item.id}`} className="block rounded-lg active:bg-muted">
                <IngredientCard
                  name={item.name}
                  quantity={item.quantity}
                  unit={item.unit}
                  expiresAt={item.expiresAt}
                  expiresSource={item.expiresSource}
                  noExpiry={item.noExpiry}
                  today={today}
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
