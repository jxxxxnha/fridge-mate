import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { PlacedMagnet } from "@/lib/daily-magnets";
import type { ShoppingListItem } from "@/lib/shopping-list";
import { shoppingPath } from "@/lib/shopping-path";
import { cn } from "@/lib/utils";
import { u } from "./door-units";
import { MemoSheet, PaperMagnet } from "./paper";
import { noteNameSize } from "./shopping-note-size";

// 2열 × 3줄. 앞 다섯 칸에 재료, 마지막 칸은 늘 [더보기]다
const NAME_CELLS = 5;

// 냉동실 문 오른쪽 위의 "장보기 목록" 포스트잇 (시안 v7 01). 사용자가 담은 재료 이름만 담은 순서대로 쓴다. 추천한 재료는 쓰지 않는다.
// 전체가 버튼 하나이고 장보기 화면으로 간다. 비었거나 읽지 못해도 자리를 지켜서 장보기로 갈 수 있게 한다.
// 시안 v7 좌표 왼쪽 151, 위 176, 폭 211, 2° 기울임. 아래끝이 문 틈(344)보다 위라 짧은 화면 계산(paper-frame.tsx)에는 넣지 않는다
export async function ShoppingNote({ list, magnet }: { list: Promise<ShoppingListItem[] | null>; magnet: PlacedMagnet }) {
  const items = await list;
  return (
    <div className="absolute" style={{ left: u(151), top: u(176), width: u(211), transform: "rotate(2deg)" }}>
      <Link
        href={shoppingPath("home")}
        className="group relative flex flex-col"
        style={{ minHeight: u(152), padding: `${u(22)} ${u(14)} ${u(8)}` }}
      >
        <MemoSheet paper="pink" />
        <PaperMagnet magnet={magnet} />
        <span className="font-memo font-normal" style={{ fontSize: u(23), marginBottom: u(2) }}>
          장보기 목록
        </span>
        {items && items.length > 0 ? (
          <span className="grid grid-cols-2" style={{ columnGap: u(14) }}>
            {Array.from({ length: NAME_CELLS }, (_, index) => (
              <NameCell key={index} name={items[index]?.name} />
            ))}
            <More />
          </span>
        ) : (
          <>
            <span
              role={items ? undefined : "status"}
              className="font-semibold text-door-ink-sub"
              style={{ fontSize: u(15), paddingTop: u(6) }}
            >
              {items ? "담은 재료 없음" : "불러오지 못함"}
            </span>
            <span className="mt-auto flex justify-end">
              <More />
            </span>
          </>
        )}
      </Link>
    </div>
  );
}

function NameCell({ name }: { name: string | undefined }) {
  const { size, twoLines } = noteNameSize(name ?? "");
  return (
    <span className="flex items-center border-b border-dashed border-door-line font-bold" style={{ minHeight: u(30) }}>
      <span className={cn("min-w-0 break-words", twoLines && "leading-[1.1]")} style={{ fontSize: u(size) }}>
        {name}
      </span>
    </span>
  );
}

function More() {
  return (
    <span
      className="flex items-end justify-end font-semibold text-door-ink-sub"
      style={{ minHeight: u(30), fontSize: u(13), paddingBottom: u(4) }}
    >
      더보기
      <ChevronRight aria-hidden style={{ width: u(15), height: u(17) }} />
    </span>
  );
}
