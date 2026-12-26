import type { MouseEvent, ReactNode } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { RECORD_KINDS, RECORD_LABELS, type RecordKind } from "@/lib/consumption-calendar";
import { cn } from "@/lib/utils";

// 소비 기록 캘린더(consumption-calendar.tsx)와 불러오는 동안의 자리(page.tsx)가 같이 쓰는 틀 (시안 04).
// 둘이 같은 자리, 같은 높이로 그려져야 달을 넘길 때 화면이 덜컹이지 않는다.

/** 직접 소비·레시피 사용·폐기 점 색 (globals.css의 --record-*) */
export const RECORD_DOT: Readonly<Record<RecordKind, string>> = {
  eaten: "bg-record-eaten",
  cooked: "bg-record-cooked",
  discarded: "bg-record-discarded",
};

/** 캘린더 묶음의 이름표인 "소비 기록" 제목의 id */
export const RECORDS_HEADING_ID = "consumption-records";

/** 날짜 칸 하나 (시안: 높이 66px) */
export const DAY_CELL = "relative h-16.5";

/** 날짜 카드 바깥 틀. 기록이 없는 날의 높이가 불러오는 동안의 자리 높이다 */
export const DAY_CARD = "mt-3.5 rounded-sm border border-line bg-card px-4 py-3.5";

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

export type MonthNav = {
  /** "2026 · 12월" */
  title: string;
  /** "2026년 12월" */
  spokenTitle: string;
  /** 앞뒤 달 주소. 넘길 달이 없으면 null */
  prevHref: string | null;
  nextHref: string | null;
};

/** 달 넘기기 버튼의 방향 */
export type MonthDirection = "prev" | "next";

/**
 * "소비 기록" 제목, "재료 개수 기준"(시안 v7), 달 넘기기. month가 null이면 불러오는 중이라 달 이름 자리만 비워 둔다.
 * "재료 개수 기준"은 요일처럼 시안 색(--ink-muted) 그대로다. 화면 배경이 아직 밝은 위쪽이라 대비 4.5:1을 넘는다.
 * 좁은 화면에서는 "재료 개수 기준"이 제목 아래로 내려간다. onNavigate는 달 버튼을 누를 때 캘린더가 초점을 챙기려고 받는다
 */
export function RecordsHeading({
  month,
  onNavigate,
}: {
  month: MonthNav | null;
  onNavigate?: (direction: MonthDirection, event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <div className="mt-2.5 flex items-center justify-between gap-2">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
        <h2 id={RECORDS_HEADING_ID} className="text-[17px] font-extrabold">
          소비 기록
        </h2>
        <span className="text-xs font-medium text-ink-muted">재료 개수 기준</span>
      </div>
      {/* 버튼은 시안(36px)보다 큰 44px라, 오른쪽 화살표가 시안 자리에 오게 조금 밖으로 뺀다 */}
      <div className="-mr-1 flex items-center gap-0.5">
        <MonthLink href={month?.prevHref ?? null} direction="prev" label="이전 달" onNavigate={onNavigate}>
          <ChevronLeft aria-hidden className="size-4.5" />
        </MonthLink>
        {month ? (
          // 달이 바뀌면 화면 읽기 프로그램이 새 달 이름("2026년 11월")을 읽는다. 처음 뜰 때는 읽지 않는다
          <span aria-live="polite" className="text-sm font-bold tabular-nums">
            <span aria-hidden>{month.title}</span>
            <span className="sr-only">{month.spokenTitle}</span>
          </span>
        ) : (
          <span aria-hidden className="h-5 w-17" />
        )}
        <MonthLink href={month?.nextHref ?? null} direction="next" label="다음 달" onNavigate={onNavigate}>
          <ChevronRight aria-hidden className="size-4.5" />
        </MonthLink>
      </div>
    </div>
  );
}

// 달 넘기기. 방문 기록(history)을 쌓지 않고 바꿔서, 뒤로 가기를 누르면 달을 거슬러 가지 않고 앞 화면으로 간다.
// 스크롤은 그대로 둔다. 캘린더가 화면 가운데에 있어서 맨 위로 올라가면 보던 자리를 잃는다.
// data-month-nav는 끝 달에 닿아 누른 버튼이 흐려질 때 캘린더가 반대쪽 버튼을 찾아 초점을 옮기는 표시다
function MonthLink({
  href,
  direction,
  label,
  onNavigate,
  children,
}: {
  href: string | null;
  direction: MonthDirection;
  label: string;
  onNavigate?: (direction: MonthDirection, event: MouseEvent<HTMLAnchorElement>) => void;
  children: ReactNode;
}) {
  if (href === null) {
    // 넘길 달이 없으면 시안처럼 흐리게 둔다. 누를 수 없어서 읽기 프로그램에도 알리지 않는다
    return (
      <span aria-hidden className="flex size-11 items-center justify-center opacity-30">
        {children}
      </span>
    );
  }
  return (
    <Link
      href={href}
      replace
      scroll={false}
      aria-label={label}
      data-month-nav={direction}
      onClick={onNavigate && ((event) => onNavigate(direction, event))}
      className="flex size-11 items-center justify-center rounded-sm active:bg-ink/5"
    >
      {children}
    </Link>
  );
}

/** 그달의 직접 소비·레시피 사용·폐기 수 (재료 개수 기준). counts가 null이면 불러오는 중이라 숫자를 비워 둔다. 좁으면 다음 줄로 넘긴다 */
export function RecordCounts({ counts }: { counts: Readonly<Record<RecordKind, number>> | null }) {
  return (
    <ul className="mt-1.5 mb-3 flex min-h-5 flex-wrap gap-x-3.5 gap-y-1">
      {RECORD_KINDS.map((kind) => (
        <li key={kind} className="flex items-center gap-1.5 text-[13px] text-ink-sub">
          <span aria-hidden className={cn("size-1.75 rounded-full", RECORD_DOT[kind])} />
          {RECORD_LABELS[kind]} <b className="font-bold text-ink tabular-nums">{counts?.[kind]}</b>
        </li>
      ))}
    </ul>
  );
}

/** 요일 줄. 날짜마다 화면 읽기용 이름에 요일이 들어 있어서 읽기 프로그램에는 알리지 않는다 */
export function WeekdayRow() {
  return (
    <div aria-hidden className="grid grid-cols-7 px-0.5">
      {WEEKDAYS.map((weekday) => (
        <span key={weekday} className="pb-1.5 text-center text-xs font-medium text-ink-muted">
          {weekday}
        </span>
      ))}
    </div>
  );
}
