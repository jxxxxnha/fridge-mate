import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import { RetryButton } from "@/components/retry-button";
import type { PlacedMagnet } from "@/lib/daily-magnets";
import { formatDaysLeft } from "@/lib/expiry";
import { cn } from "@/lib/utils";
import { u } from "./door-units";
import { memoNameSize } from "./memo-name-size";
import { MemoSheet, PaperMagnet } from "./paper";
import { PaperFrame } from "./paper-frame";

const PAPER_CLASS = "relative flex flex-col";

// 높이는 시안 196에서 시작한다. 재료 이름이 줄을 넘기거나 "지난 재료 N개"가 붙으면 그만큼 아래로 길어진다.
// 아래 여백 8은 재료 3개와 "임박 재료 N개"가 196 안에 들어가고 남는 만큼이라, 이름이 짧고 지난 재료가 없으면 시안과 같은 크기다
const PAPER_STYLE: CSSProperties = {
  minHeight: u(196),
  padding: `${u(26)} ${u(16)} ${u(8)}`,
};

// 시안 v7 좌표 왼쪽 22, 위 404, 폭 178, -2° 기울임
function MemoFrame({ children }: { children: ReactNode }) {
  return (
    <PaperFrame name="memo" left={22} top={404} width={178} tilt={-2}>
      {children}
    </PaperFrame>
  );
}

export type MemoItem = { id: number; name: string; daysLeft: number };

// 문 왼쪽의 "오늘 먹을 것" 메모 (DESIGN-4 시안 01).
// 임박 재료(0~3일 남음)를 냉장고 목록과 같은 순서로 3개까지 쓰고 아래에 임박 재료 수를 쓴다 (lib/home-dashboard.ts).
// 지난 재료는 먹으라는 뜻으로 읽히지 않게 줄로 쓰지 않는다. 있으면 맨 아래에 수만 쓴다.
// 메모 전체가 버튼 하나다. 재료가 있으면 냉장고 목록, 하나도 없으면 재료 등록으로 간다
export function TodayMemo({
  total,
  items,
  expiringCount,
  expiredCount,
  magnet,
}: {
  total: number;
  items: MemoItem[];
  expiringCount: number;
  expiredCount: number;
  magnet: PlacedMagnet;
}) {
  return (
    <MemoFrame>
      <Link href={total === 0 ? "/add" : "/fridge/list"} className={cn(PAPER_CLASS, "group")} style={PAPER_STYLE}>
        <MemoSheet />
        <PaperMagnet magnet={magnet} />
        <MemoTitle />
        {total === 0 ? (
          <MemoNote>등록된 재료 없음</MemoNote>
        ) : items.length === 0 ? (
          <>
            <MemoNote>급한 재료 없음</MemoNote>
            {expiredCount > 0 && <MemoCount>지난 재료 {expiredCount}개</MemoCount>}
          </>
        ) : (
          <>
            {items.map((item) => {
              const label = formatDaysLeft(item.daysLeft);
              return (
                // 이름과 남은 날 사이도 시안 좌표로 둔다. 화면 크기와 상관없이 같은 자리에서 줄이 넘어가야 메모 길이를 잰 값이 맞는다
                <span
                  key={item.id}
                  className="flex flex-wrap items-baseline border-b border-dashed border-door-line font-bold"
                  style={{ padding: `${u(7)} 0`, columnGap: u(8) }}
                >
                  {/* 이름은 말줄임하지 않는다. 남은 날과 한 줄에 들어가지 않으면 그 줄만 14px까지 줄인다 (memo-name-size.ts).
                      그래도 안 들어가면 남은 날을 다음 줄 오른쪽으로 내리고, 이름이 줄 전체를 쓴다.
                      그보다 길면 띄어쓰기에서 줄을 넘기고, 한 낱말이 한 줄보다 길 때만 낱말 안에서 넘긴다 */}
                  <span
                    className="min-w-0 break-words break-keep"
                    style={{ fontSize: u(memoNameSize(item.name, label)) }}
                  >
                    {item.name}
                  </span>
                  {/* 오늘까지는 주황, 1~3일 남음은 노랑. 글자로도 상태를 쓴다 */}
                  <span
                    className={cn("ml-auto shrink-0 tabular-nums", item.daysLeft <= 0 ? "text-door-warn" : "text-door-soon")}
                    style={{ fontSize: u(13) }}
                  >
                    {label}
                  </span>
                </span>
              );
            })}
            <MemoCount>
              임박 재료 {expiringCount}개
              {expiredCount > 0 && (
                <>
                  <br />
                  지난 재료 {expiredCount}개
                </>
              )}
            </MemoCount>
          </>
        )}
      </Link>
    </MemoFrame>
  );
}

// 재료를 읽지 못했을 때. 다시 시도 버튼이 들어가서 메모를 링크로 두지 않는다
export function MemoError({ magnet }: { magnet: PlacedMagnet }) {
  return (
    <MemoFrame>
      <div className={PAPER_CLASS} style={PAPER_STYLE}>
        <MemoSheet />
        <PaperMagnet magnet={magnet} />
        <MemoTitle />
        <MemoNote role="status">불러오지 못함</MemoNote>
        <div className="self-start" style={{ marginTop: u(8) }}>
          <RetryButton />
        </div>
      </div>
    </MemoFrame>
  );
}

function MemoTitle() {
  return (
    <span className="font-memo font-normal" style={{ fontSize: u(23), marginBottom: u(4) }}>
      오늘 먹을 것
    </span>
  );
}

// 메모 맨 아래의 수. 두 줄이면 줄 사이를 띄우지 않는다
function MemoCount({ children }: { children: ReactNode }) {
  return (
    <span className="text-door-ink-sub tabular-nums" style={{ marginTop: u(8), fontSize: u(12) }}>
      {children}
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
