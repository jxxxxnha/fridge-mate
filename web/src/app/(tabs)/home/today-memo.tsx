import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import { RetryButton } from "@/components/retry-button";
import type { PlacedMagnet } from "@/lib/daily-magnets";
import { formatDaysLeft } from "@/lib/expiry";
import { cn } from "@/lib/utils";
import { u } from "./door-units";
import { MemoSheet, PaperMagnet } from "./paper";

// 기울기(transform)가 쌓임 맥락을 만들어 종이 그림(MemoSheet, -z-10)이 글자 바로 뒤에 깔린다
const PAPER_CLASS = "absolute flex flex-col";

const PAPER_STYLE: CSSProperties = {
  left: u(22),
  top: u(384),
  width: u(178),
  height: u(196),
  padding: `${u(26)} ${u(16)} 0`,
  transform: "rotate(-2deg)",
};

export type MemoItem = { id: number; name: string; daysLeft: number };

// 문 왼쪽의 "오늘 먹을 것" 메모 (DESIGN-4 시안 01).
// 임박·지남 재료를 냉장고 목록과 같은 기준, 같은 순서로 3개까지 쓰고 아래에 전체 개수를 쓴다 (lib/home-dashboard.ts).
// 메모 전체가 버튼 하나다. 재료가 있으면 냉장고 목록, 하나도 없으면 재료 등록으로 간다
export function TodayMemo({
  total,
  items,
  expiringCount,
  magnet,
}: {
  total: number;
  items: MemoItem[];
  expiringCount: number;
  magnet: PlacedMagnet;
}) {
  return (
    <Link
      href={total === 0 ? "/add" : "/fridge"}
      className={cn(PAPER_CLASS, "group")}
      style={PAPER_STYLE}
    >
      <MemoSheet />
      <PaperMagnet magnet={magnet} />
      <MemoTitle />
      {total === 0 ? (
        <MemoNote>등록된 재료 없음</MemoNote>
      ) : items.length === 0 ? (
        <MemoNote>급한 재료 없음</MemoNote>
      ) : (
        <>
          {items.map((item) => (
            <span
              key={item.id}
              className="flex items-baseline justify-between gap-2 border-b border-dashed border-door-line font-bold"
              style={{ padding: `${u(7)} 0` }}
            >
              <span className="min-w-0 truncate" style={{ fontSize: u(16) }}>
                {item.name}
              </span>
              {/* 지남·오늘까지는 주황, 1~3일 남음은 노랑. 글자로도 상태를 쓴다 */}
              <span
                className={cn("shrink-0 tabular-nums", item.daysLeft <= 0 ? "text-door-warn" : "text-door-soon")}
                style={{ fontSize: u(13) }}
              >
                {formatDaysLeft(item.daysLeft)}
              </span>
            </span>
          ))}
          <span className="text-door-ink-sub tabular-nums" style={{ marginTop: u(8), fontSize: u(12) }}>
            임박 재료 {expiringCount}개
          </span>
        </>
      )}
    </Link>
  );
}

// 재료를 읽지 못했을 때. 다시 시도 버튼이 들어가서 메모를 링크로 두지 않는다
export function MemoError({ magnet }: { magnet: PlacedMagnet }) {
  return (
    <div className={PAPER_CLASS} style={PAPER_STYLE}>
      <MemoSheet />
      <PaperMagnet magnet={magnet} />
      <MemoTitle />
      <MemoNote role="status">불러오지 못함</MemoNote>
      <div className="self-start" style={{ marginTop: u(8) }}>
        <RetryButton />
      </div>
    </div>
  );
}

function MemoTitle() {
  return (
    <span className="font-memo font-normal" style={{ fontSize: u(23), marginBottom: u(4) }}>
      오늘 먹을 것
    </span>
  );
}

function MemoNote({ children, role }: { children: ReactNode; role?: "status" }) {
  return (
    <span role={role} className="font-semibold text-door-ink-sub" style={{ fontSize: u(15), paddingTop: u(6) }}>
      {children}
    </span>
  );
}
