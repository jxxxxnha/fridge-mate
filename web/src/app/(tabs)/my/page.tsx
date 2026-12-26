import { Suspense } from "react";
import { io } from "next/cache";
import {
  buildCalendarMonth,
  defaultSelectedDay,
  monthOf,
  myPagePath,
  resolveMonth,
  shiftMonth,
} from "@/lib/consumption-calendar";
import { getTodayKST } from "@/lib/expiry";
import { cn } from "@/lib/utils";
import { DAY_CARD, DAY_CELL, RECORDS_HEADING_ID, RecordCounts, RecordsHeading, WeekdayRow } from "./calendar-parts";
import { ConsumptionCalendar } from "./consumption-calendar";
import { getMonthRecords, getMyAccount } from "./my-data";

// 마이페이지의 소비 기록 캘린더 (시안 04, 설계 문서 2장 P1 "소비·폐기 기록 보기").
// 프로필, 냉털 성공, 메뉴는 layout.tsx에 있다. 달을 넘기면(?month=YYYY-MM) 이 페이지만 다시 그려서 나머지는 그대로 있다.

type MyPageSearchParams = Promise<{ month?: string | string[] }>;

export default function MyPage({ searchParams }: { searchParams: MyPageSearchParams }) {
  return (
    <Suspense fallback={<CalendarFallback />}>
      <ConsumptionRecords searchParams={searchParams} />
    </Suspense>
  );
}

async function ConsumptionRecords({ searchParams }: { searchParams: MyPageSearchParams }) {
  const { month: param } = await searchParams;
  await io();
  const today = getTodayKST();
  const currentMonth = monthOf(today);

  // 가입한 달을 읽는 동안 기록도 같이 읽는다. 맞춘 달이 처음 읽은 달과 다를 때만 한 번 더 읽는다:
  // 주소를 고쳐 가입한 달보다 앞을 달라고 했을 때, 가입한 달을 몰라 지난 달 주소를 이번 달로 맞출 때
  const wanted = resolveMonth(param, currentMonth, null);
  const [account, wantedRecords] = await Promise.all([getMyAccount(), getMonthRecords(wanted)]);
  // 가입한 달을 모르면 이번 달만 보여 준다
  const firstMonth = account?.firstMonth ?? currentMonth;
  const month = resolveMonth(param, currentMonth, firstMonth);
  const records = month === wanted ? wantedRecords : await getMonthRecords(month);
  // 기록을 못 읽으면 캘린더만 숨긴다 (my-data.ts가 오류를 남긴다)
  if (!records) return null;

  const calendar = buildCalendarMonth(month, records, today);
  // 달을 넘겨도 캘린더를 새로 만들지 않는다 (key를 주지 않는다). 키보드로 누른 달 버튼에 초점이 남는다
  return (
    <ConsumptionCalendar
      calendar={calendar}
      initialDay={defaultSelectedDay(calendar, today)}
      prevHref={month > firstMonth ? myPagePath(shiftMonth(month, -1), currentMonth) : null}
      nextHref={month < currentMonth ? myPagePath(shiftMonth(month, 1), currentMonth) : null}
    />
  );
}

// 기록을 불러오는 동안의 자리. 다섯 주짜리 달과 기록 없는 날짜 카드의 높이를 비워 둬서, 기록이 뜰 때 아래 메뉴가 덜 밀린다
function CalendarFallback() {
  return (
    <section aria-labelledby={RECORDS_HEADING_ID} aria-busy className="flex flex-col">
      <RecordsHeading month={null} />
      <RecordCounts counts={null} />
      <WeekdayRow />
      <div aria-hidden className="grid grid-cols-7 px-0.5">
        {Array.from({ length: 35 }, (_, index) => (
          <div key={index} className={DAY_CELL} />
        ))}
      </div>
      {/* 날짜 카드의 기록 없는 날 높이: 위아래 여백 28 + 제목 24 + 간격 12 + 글자 20 + 테두리 2 */}
      <div aria-hidden className={cn(DAY_CARD, "h-21.5")} />
    </section>
  );
}
