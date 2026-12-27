"use client";

import type { CSSProperties, ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { ChevronRight, X } from "lucide-react";
import { cn } from "cn";
import { formatQuantity } from "@/components/ingredient/format";
import { Drawer, DrawerClose, DrawerContent, DrawerTitle, DrawerTrigger } from "@/components/ui/drawer";
import { formatDaysLeft, getDaysLeft, getExpiryStatus } from "@/lib/expiry";

// 같은 재료 묶음 목록 창 (시안 02-2 FridgeGroupSheet, RoomGroup). 냉장고 안과 실온 칸에서 묶음이 둘 이상인 아이콘을 누르면 아래에서 올라온다.
// 윗줄: 재료 그림, 이름, "소비기한 N가지"(기한 지남 아이콘이면 "기한 지남"), 오른쪽에 총량, 닫기.
// 총량이 길어 이름 옆에 들어가지 않으면(좁은 화면, 단위가 섞인 "500g + 2개 + 1팩") 이름 아래 줄로 내린다. 닫기 자리는 늘 남는다.
// 수량을 모르는 묶음은 줄에 양을 비운다(목록 카드와 같다). 그런 묶음이 하나라도 있으면 전체 양을 알 수 없어 총량을 숨긴다.
// 목록: 소비기한 가까운 순. 한 줄이 묶음 하나이고, 누르면 그 묶음의 재료 수정 화면(/fridge/[id])으로 간다.
// 기한 없음(소금, 물)인 묶음은 목록 카드처럼 날짜 자리를 비운다.
// 닫기: 어두운 곳, X, 아래로 끌기. 0.26초에 올라오고, 움직임을 줄이는 설정이면 바로 뜬다

export type SheetBatch = {
  id: number;
  expiresAt: string | null;
  quantity: number | null;
  unit: string;
  /** 기한 없음(소금, 물). lib/expiry.ts의 isNoExpiry */
  noExpiry: boolean;
};

type GroupSheetProps = {
  name: string;
  photo: string | null;
  /** 기한 지난 묶음을 모은 아이콘이면 true */
  expired: boolean;
  /** 소비기한 가짓수 */
  kinds: number;
  /** 소비기한 가까운 순 */
  batches: SheetBatch[];
  today: string;
  /** 아이콘(누르는 곳)의 자리와 움직임. 장면의 재료와 같다 (scene-item.tsx) */
  className: string;
  style: CSSProperties;
  label: string;
  children: ReactNode;
};

export function GroupSheet({ name, photo, expired, kinds, batches, today, className, style, label, children }: GroupSheetProps) {
  const total = formatTotal(batches);
  return (
    <Drawer>
      <DrawerTrigger className={className} style={style} aria-label={label}>
        {children}
      </DrawerTrigger>
      <DrawerContent className="mx-auto max-w-[480px] rounded-t-md border-t-0 shadow-[0_-12px_30px_rgba(0,0,0,0.18)] duration-[260ms] motion-reduce:transition-none">
        <div className="flex min-h-0 flex-1 flex-col px-4 pt-2 pb-[calc(28px+env(safe-area-inset-bottom))] text-ink">
          <span aria-hidden className="h-1 w-9 self-center rounded-full bg-line" />
          <div className="flex items-start gap-3 pt-3 pb-3.5">
            {photo ? (
              <Image src={photo} alt="" width={132} height={132} unoptimized className="size-13 flex-none object-contain" />
            ) : (
              <span
                aria-hidden
                className="flex size-13 flex-none items-center justify-center rounded-full bg-main-tint text-[22px] font-extrabold text-scene-initial"
              >
                {Array.from(name)[0]}
              </span>
            )}
            {/*
              이름과 총량. 둘이 한 줄에 들어가지 않으면 총량이 아래 줄 오른쪽으로 내려가고, 거기서도 길면 "+" 뒤에서 줄을 바꾼다.
              이름 칸은 grow(글자 폭에서 시작)여야 한다. flex-1(폭 0에서 시작)이면 총량이 내려가지 않고 이름이 눌린다.
              한 줄일 때는 그림(52px) 높이 가운데에 놓인다
            */}
            <div className="flex min-h-13 min-w-0 flex-1 flex-wrap items-center justify-end gap-x-3 gap-y-1">
              <span className="flex min-w-0 grow flex-col gap-[3px]">
                <DrawerTitle className="text-[19px] leading-tight font-extrabold break-keep wrap-anywhere text-ink">{name}</DrawerTitle>
                {(expired || kinds > 1) && (
                  <span className="text-[13px] font-semibold text-ink-sub">{expired ? "기한 지남" : `소비기한 ${kinds}가지`}</span>
                )}
              </span>
              {total !== null && (
                <span className="flex min-w-0 flex-col items-end gap-px">
                  <span className="text-xs text-ink-sub">총</span>
                  <b className="text-right text-2xl leading-[1.1] font-extrabold break-keep tabular-nums">{total}</b>
                </span>
              )}
            </div>
            {/* 그림(52px) 높이 가운데 (위 4px) */}
            <DrawerClose
              aria-label="닫기"
              className="-mr-2.5 mt-1 flex size-11 flex-none items-center justify-center rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:opacity-70"
            >
              <X aria-hidden className="size-5 text-ink-sub" strokeWidth={2.2} />
            </DrawerClose>
          </div>
          <ul className="min-h-0 overflow-y-auto">
            {batches.map((batch) => (
              <li key={batch.id} className="border-t border-line">
                <Link
                  href={`/fridge/${batch.id}`}
                  className="flex h-14 items-center gap-2.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:opacity-70"
                >
                  {!batch.noExpiry && (
                    <>
                      <b className="text-[15px] font-bold">{formatUntil(batch.expiresAt)}</b>
                      <DaysChip expiresAt={batch.expiresAt} today={today} />
                    </>
                  )}
                  {batch.quantity !== null && (
                    <b className="ml-auto text-base font-extrabold tabular-nums">
                      {formatQuantity(batch.quantity)}
                      {batch.unit}
                    </b>
                  )}
                  <ChevronRight
                    aria-hidden
                    className={cn("size-4 flex-none text-ink-sub", batch.quantity === null && "ml-auto")}
                    strokeWidth={2.2}
                  />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </DrawerContent>
    </Drawer>
  );
}

/** "2026-12-28" → "12/28까지". 모르면 "소비기한 미등록" (재료 카드와 같은 말) */
function formatUntil(expiresAt: string | null): string {
  if (expiresAt === null) return formatDaysLeft(null);
  const [, month, day] = expiresAt.split("-").map(Number);
  return `${month}/${day}까지`;
}

// 칩 색: 지남은 회색 바탕에 흰 글씨, 0~3일 남음은 연주황 바탕에 주황 글씨, 그 뒤는 연회색 바탕. 소비기한을 모르면 칩이 없다
function DaysChip({ expiresAt, today }: { expiresAt: string | null; today: string }) {
  if (expiresAt === null) return null;
  const status = getExpiryStatus(expiresAt, today);
  return (
    <span
      className={cn(
        "rounded-sm px-[7px] py-0.5 text-xs font-bold whitespace-nowrap tabular-nums",
        status === "expired" ? "bg-expired text-white" : status === "expiring" ? "bg-warn-tint text-warn" : "bg-chip text-ink-sub",
      )}
    >
      {status === "expiring" && <span className="sr-only">임박, </span>}
      {formatDaysLeft(getDaysLeft(expiresAt, today))}
    </span>
  );
}

/**
 * 총량. 단위가 같은 묶음끼리 더한다. 단위가 섞여 있으면 "500g + 1통"처럼 잇는다 (단위 순서는 가까운 묶음 순).
 * "+" 앞은 줄을 바꾸지 않는 칸이라, 줄이 넘치면 "+" 뒤에서 바꾼다 ("500g + 2개 +" / "1팩").
 * 수량을 모르는 묶음이 하나라도 있으면 null(총량을 숨김). 아는 양만 더하면 실제보다 적어 보인다
 */
function formatTotal(batches: readonly SheetBatch[]): string | null {
  const sums = new Map<string, number>();
  for (const { quantity, unit } of batches) {
    if (quantity === null) return null;
    sums.set(unit, (sums.get(unit) ?? 0) + quantity);
  }
  return [...sums].map(([unit, quantity]) => `${formatQuantity(quantity)}${unit}`).join("\u00a0+ ");
}
