"use client";

import { useEffect, useRef, useState, type MouseEvent, type Ref } from "react";
import Image from "next/image";
import { CookingPot } from "lucide-react";
import {
  RECORD_LABELS,
  type CalendarDay,
  type CalendarMonth,
  type DayEntry,
  type DayObject,
  type RecordKind,
} from "@/lib/consumption-calendar";
import { cn } from "@/lib/utils";
import {
  DAY_CARD,
  DAY_CELL,
  RECORD_DOT,
  RECORDS_HEADING_ID,
  RecordCounts,
  RecordsHeading,
  WeekdayRow,
  type MonthDirection,
  type MonthNav,
} from "./calendar-parts";

const DAY_CARD_ID = "consumption-day";

type ConsumptionCalendarProps = {
  calendar: CalendarMonth;
  /** 처음 펼칠 날 (defaultSelectedDay) */
  initialDay: string;
  prevHref: MonthNav["prevHref"];
  nextHref: MonthNav["nextHref"];
};

// 마이페이지 소비 기록 캘린더 (시안 04). 칸마다 그날 다 쓴 재료 그림(요리로 다 쓴 재료, 직접 소비, 폐기)을 3개까지 겹쳐 그리고,
// 날짜를 누르면 아래 날짜 카드에 그날 기록을 모두 보여 준다. 고른 날은 브라우저에서만 바뀌어서 이 컴포넌트를 브라우저에서 돌린다.
// 달이 바뀌어도 새로 만들지 않고 고른 날만 그달의 처음 날로 돌린다. 그래서 키보드로 누른 달 버튼에 초점이 남는다.
export function ConsumptionCalendar({ calendar, initialDay, prevHref, nextHref }: ConsumptionCalendarProps) {
  // 고른 날은 그 달과 같이 기억한다. 달이 바뀌면 그달의 처음 날로 돌린다 (React 문서: props가 바뀔 때 state 맞추기)
  const [picked, setPicked] = useState({ month: calendar.month, day: initialDay });
  if (picked.month !== calendar.month) setPicked({ month: calendar.month, day: initialDay });
  const selectedDay = picked.month === calendar.month ? picked.day : initialDay;
  const selected = calendar.days.find((day) => day.day === selectedDay) ?? calendar.days[0];
  const sectionRef = useRef<HTMLElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  // 초점이 있던 달 버튼을 눌렀을 때 그 방향. 끝 달에 닿아 그 버튼이 흐려지면 초점이 사라져서 반대쪽 버튼으로 옮긴다
  const focusedNav = useRef<MonthDirection | null>(null);

  useEffect(() => {
    const direction = focusedNav.current;
    focusedNav.current = null;
    // 누른 버튼이 그대로 있으면 초점도 그대로 있다
    if (direction === null || (document.activeElement !== null && document.activeElement !== document.body)) return;
    const other = direction === "prev" ? "next" : "prev";
    sectionRef.current?.querySelector<HTMLElement>(`[data-month-nav="${other}"]`)?.focus();
  }, [calendar.month]);

  // 손가락으로 누르면 링크에 초점이 가지 않는다 (iPhone). 그때는 초점을 옮기지 않는다
  function rememberNav(direction: MonthDirection, event: MouseEvent<HTMLAnchorElement>) {
    focusedNav.current = document.activeElement === event.currentTarget ? direction : null;
  }

  function select(day: string) {
    setPicked({ month: calendar.month, day });
    // 날짜 카드가 화면 밖이면 보이는 만큼만 내린다. 이미 보이면 움직이지 않는다
    requestAnimationFrame(() => {
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      cardRef.current?.scrollIntoView({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" });
    });
  }

  return (
    <section ref={sectionRef} aria-labelledby={RECORDS_HEADING_ID} className="flex flex-col">
      <RecordsHeading
        month={{ title: calendar.title, spokenTitle: calendar.spokenTitle, prevHref, nextHref }}
        onNavigate={rememberNav}
      />
      <RecordCounts counts={calendar.counts} />
      <WeekdayRow />
      <ol className="grid grid-cols-7 px-0.5">
        {calendar.days.map((day, index) => (
          <li
            key={day.day}
            // 오늘 뒤의 날은 기록이 없고 누를 수 없어서 읽기 프로그램에 알리지 않는다
            aria-hidden={day.isFuture || undefined}
            // 1일은 그 요일 칸에서 시작한다
            style={index === 0 ? { gridColumnStart: calendar.leadingBlanks + 1 } : undefined}
          >
            <DayCell day={day} selected={day.day === selected.day} onSelect={select} />
          </li>
        ))}
      </ol>
      <DayCard ref={cardRef} day={selected} />
    </section>
  );
}

function DayCell({ day, selected, onSelect }: { day: CalendarDay; selected: boolean; onSelect: (day: string) => void }) {
  const content = (
    <>
      <span className="absolute top-0.75 left-1.25 z-10 flex items-center gap-0.75 text-[11px] leading-5 font-bold tabular-nums">
        <DayNumber day={day} selected={selected} />
        {day.kinds.map((kind) => (
          <span key={kind} className={cn("size-1.25 rounded-full", RECORD_DOT[kind])} />
        ))}
      </span>
      {day.objects.map((object, index) => (
        <CellObject key={object.key} object={object} layer={index + 1} />
      ))}
    </>
  );

  if (day.isFuture) return <div className={DAY_CELL}>{content}</div>;

  return (
    <button
      type="button"
      // 날짜와 그날 기록 전부. 날짜 카드를 따로 읽지 않아도 알 수 있다
      aria-label={day.label}
      aria-current={selected || undefined}
      aria-controls={DAY_CARD_ID}
      onClick={() => onSelect(day.day)}
      className={cn(DAY_CELL, "block w-full rounded-sm active:bg-ink/5")}
    >
      {content}
    </button>
  );
}

// 날짜 숫자는 모두 오늘의 원(시안 20px)과 같은 자리에 둔다. 오늘은 검은 원이고, 오늘이 아닌 날을 고르면 테두리 원이다.
// 자리가 같아서 골라도 숫자와 점이 옆으로 밀리지 않고, 테두리가 점에 겹치지 않는다
function DayNumber({ day, selected }: { day: CalendarDay; selected: boolean }) {
  return (
    <span
      className={cn(
        "flex h-5 min-w-5 items-center justify-center rounded-full",
        day.isToday ? "bg-ink text-background" : day.isFuture && "text-ink-muted",
        selected && !day.isToday && "ring-1 ring-ink",
      )}
    >
      {day.date}
    </span>
  );
}

// 칸 그림 하나. 자리와 기울기는 lib/consumption-calendar.ts가 정한다 (시안의 calc(50% ± …), calc(56% ± …)).
// 칸보다 커도 옆 칸으로 넘쳐 보이게 둔다 (시안). 날짜 숫자는 그림보다 위다
function CellObject({ object, layer }: { object: DayObject; layer: number }) {
  return (
    <Image
      src={object.photo}
      alt=""
      width={object.size}
      height={object.size}
      // 이미 작게 줄여 둔 파일이라 서버에서 다시 줄이지 않는다
      unoptimized
      className={cn(
        "pointer-events-none absolute max-w-none object-contain drop-shadow-photo",
        // 버린 재료는 회색으로 흐리게 (시안). 어두운 바탕에서는 너무 묻혀서 덜 흐리게 한다
        object.discarded && "opacity-45 grayscale dark:opacity-60",
      )}
      style={{
        width: object.size,
        height: object.size,
        left: `calc(50% - ${object.size / 2}px + ${object.x}px)`,
        top: `calc(56% - ${object.size / 2}px + ${object.y}px)`,
        transform: `rotate(${object.rotate}deg)`,
        zIndex: layer,
      }}
    />
  );
}

// 고른 날의 기록 카드. 시안의 유리 효과 대신 흰 바탕이다 (DESIGN.md 3장)
function DayCard({ day, ref }: { day: CalendarDay; ref: Ref<HTMLDivElement> }) {
  return (
    <div
      ref={ref}
      id={DAY_CARD_ID}
      // 화면 아래 탭 바에 가리지 않을 만큼 띄우고 멈춘다
      className={cn(DAY_CARD, "flex scroll-mb-[calc(5rem+env(safe-area-inset-bottom))] flex-col gap-3")}
    >
      <p className="flex items-baseline gap-2">
        <span className="text-[15px] leading-6 font-bold">{day.title}</span>
        {day.isToday && <span className="text-[13px] text-ink-sub">오늘</span>}
      </p>
      {day.entries.length === 0 ? (
        <p className="text-[13px] leading-5 text-ink-sub">기록 없음</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {day.entries.map((entry, index) => (
            // 날짜를 바꾸면 줄을 새로 그린다. 레시피 사진을 못 불러온 표시가 다른 날로 넘어가지 않게 한다
            <EntryRow key={`${day.day}:${index}`} entry={entry} />
          ))}
        </ul>
      )}
    </div>
  );
}

function EntryRow({ entry }: { entry: DayEntry }) {
  const detail = entry.kind === "cooked" ? entry.ingredients : entry.kind === "discarded" ? entry.note : null;
  return (
    <li className="flex items-center gap-3">
      {entry.kind === "cooked" ? (
        <RecipePhoto src={entry.imageUrl} />
      ) : (
        <IngredientPhoto photo={entry.photo} discarded={entry.kind === "discarded"} />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p
          className={cn(
            "text-[15px] font-semibold break-words break-keep",
            entry.kind === "discarded" && "text-ink-sub",
          )}
        >
          {entry.name}
        </p>
        {detail && <p className="text-[13px] break-words break-keep text-ink-sub">{detail}</p>}
      </div>
      <KindTag kind={entry.kind} text={entry.kind === "cooked" ? entry.tag : RECORD_LABELS[entry.kind]} />
    </li>
  );
}

// 줄 오른쪽의 점 + 표시. 요리 줄은 "냉털 +N"일 때 점 색만으로는 종류를 못 알아들어서 읽기 프로그램에 종류 이름을 먼저 알린다
function KindTag({ kind, text }: { kind: RecordKind; text: string }) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center gap-1.5 text-[13px] font-semibold",
        kind === "discarded" ? "text-ink-sub" : "text-ink",
      )}
    >
      <span aria-hidden className={cn("size-1.75 rounded-full", RECORD_DOT[kind])} />
      {text !== RECORD_LABELS[kind] && <span className="sr-only">{RECORD_LABELS[kind]}, </span>}
      {text}
    </span>
  );
}

// 재료 그림. 사진이 없는 재료는 자리만 비워 둔다 (DESIGN.md 4장 "재료 사진"). 크기는 시안 v7처럼 48px 자리에 46px다
function IngredientPhoto({ photo, discarded }: { photo: string | null; discarded: boolean }) {
  return (
    <span className="flex size-12 shrink-0 items-center justify-center">
      {photo && (
        <Image
          src={photo}
          alt=""
          width={46}
          height={46}
          unoptimized
          className={cn(
            "size-11.5 -rotate-18 object-contain drop-shadow-photo",
            discarded && "opacity-45 grayscale dark:opacity-60",
          )}
        />
      )}
    </span>
  );
}

// 레시피 사진. 식약처 서버 주소라 레시피 화면처럼 최적화 없이 띄우고, 없거나 못 불러오면 냄비 아이콘을 둔다
function RecipePhoto({ src }: { src: string | null }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="relative flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-line">
      {src && !failed ? (
        <Image src={src} alt="" fill unoptimized sizes="48px" className="object-cover" onError={() => setFailed(true)} />
      ) : (
        <CookingPot aria-hidden className="size-5 text-ink-sub" />
      )}
    </span>
  );
}
