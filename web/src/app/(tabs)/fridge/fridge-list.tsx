"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Search, X } from "lucide-react";
import { FIELD } from "@/components/form-styles";
import { IngredientCard } from "@/components/ingredient/ingredient-card";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isStorageType, type StorageType } from "@/lib/expiry";
import { STORAGE_TYPE_LABELS } from "@/lib/review-draft";
import { cn } from "@/lib/utils";
import { filterBySearch, hasSearchQuery } from "./fridge-search";

export type FridgeItem = {
  id: number;
  name: string;
  /** 모르면 null */
  quantity: number | null;
  unit: string;
  expiresAt: string | null;
  expiresSource: string | null;
  storageType: string;
  noExpiry: boolean;
  /** 재료 별명 ("계란"). 검색할 때 이름과 같이 본다 */
  aliases: string[];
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
// 검색(FRIDGE-4)도 서버에 묻지 않고 받은 목록에서 거른다. 탭과 같이 적용되고, 탭 숫자도 검색 결과 기준이다.
// 검색어는 주소에 남기지 않는다. 상세에 갔다가 뒤로 오면 Next.js가 화면을 그대로 보여 줘서(Activity) 검색어도 남아 있다.
export function FridgeList({ items, today }: { items: FridgeItem[]; today: string }) {
  const searchParams = useSearchParams();
  const param = searchParams.get("tab");
  const tab: Tab = param !== null && isStorageType(param) ? param : "all";
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center gap-4 px-4 py-16">
        <p role="status" className="text-ink-sub">
          등록된 재료 없음
        </p>
        {/* 오른쪽 아래 + 버튼이 주 버튼이라 이 버튼은 테두리만 둔다 */}
        <Link href="/add" className={cn(buttonVariants({ variant: "sub", size: "cta" }), "h-11")}>
          재료 등록
        </Link>
      </div>
    );
  }

  const searching = hasSearchQuery(query);
  const matched = filterBySearch(items, query);
  const counts: Record<Tab, number> = { all: matched.length, fridge: 0, freezer: 0, room: 0 };
  for (const item of matched) {
    if (isStorageType(item.storageType)) counts[item.storageType] += 1;
  }
  const visible = tab === "all" ? matched : matched.filter((item) => item.storageType === tab);

  function clearQuery() {
    setQuery("");
    inputRef.current?.focus();
  }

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
      {/* 화면 제목 바로 아래라 칸 위 이름표 대신 돋보기와 칸 안 글자로 알린다. 읽기 프로그램은 aria-label을 읽는다 */}
      <div role="search" className="px-4 pb-1.5">
        <div className="relative">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-ink-sub"
            strokeWidth={1.8}
          />
          <Input
            ref={inputRef}
            type="text"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            aria-label="재료 검색"
            placeholder="재료 검색"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
            }}
            className={cn(FIELD, "pr-11 pl-11 font-medium placeholder:text-ink-muted")}
          />
          {query !== "" && (
            <button
              type="button"
              aria-label="검색어 지우기"
              onClick={clearQuery}
              className="absolute top-0 right-0 flex size-11 items-center justify-center rounded-sm text-ink-sub active:bg-muted"
            >
              <X aria-hidden className="size-5" />
            </button>
          )}
        </div>
      </div>

      <div role="group" aria-label="보관 위치" className="mx-4 flex gap-5 border-b border-line px-1">
        {TABS.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            aria-pressed={tab === value}
            onClick={() => selectTab(value)}
            className={cn(
              "-mb-px flex h-11 min-w-11 items-center justify-center gap-1 border-b-2 text-[15px] active:bg-ink/5",
              tab === value
                ? "border-ink font-bold text-ink"
                : "border-transparent font-medium text-ink-muted",
            )}
          >
            {label}
            <span className={cn("font-semibold tabular-nums", tab === value && "text-main")}>
              {counts[value]}
            </span>
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <p role="status" className="px-4 py-16 text-center text-ink-sub">
          {searching ? "검색 결과 없음" : "등록된 재료 없음"}
        </p>
      ) : (
        <ul className="p-4">
          {visible.map((item) => (
            <li key={item.id}>
              {/* 재료 상세(FRIDGE-2)로 간다. 고르던 탭은 주소(?tab=)에 남아 뒤로 오면 그대로다 */}
              <Link href={`/fridge/${item.id}`} className="block active:bg-ink/5">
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
