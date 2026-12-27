import type { CSSProperties } from "react";
import Image from "next/image";
import type { PlacedMagnet } from "@/lib/daily-magnets";
import { cn } from "@/lib/utils";
import { u } from "./door-units";

// 메모지·폴라로이드 그림과 그림자. 글자 뒤에 따로 깐다.
// 그림자(filter)를 글자가 든 칸에 걸면 크롬이 손글씨 글꼴을 받은 뒤 글자 일부를 다시 그리지 않아 빈칸으로 남는다.
// 그래서 그림자는 이 층에만 걸고 글자는 그 밖에 둔다. 놓는 칸은 transform(기울기)이 있어 이 층(-z-10)이 문 그림 아래로 내려가지 않는다.
// 누르면 종이가 조금 어두워진다 (놓는 칸에 group을 단다)
const SHEET_CLASS = "absolute inset-0 -z-10 drop-shadow-paper group-active:brightness-95";

// 메모지는 크기가 정해져 있어 그림을 칸에 맞춰 늘인다. 연두는 오늘 먹을 것, 분홍은 장보기 목록이다
export function MemoSheet({ paper = "lime" }: { paper?: "lime" | "pink" }) {
  return (
    <span
      aria-hidden
      className={cn(SHEET_CLASS, "bg-[length:100%_100%] bg-no-repeat")}
      style={{ backgroundImage: `url(/design/paper/${paper}.webp)` }}
    />
  );
}

// 폴라로이드는 레시피 이름 줄 수만큼 아래로 길어진다. 그림(399 × 431)에 검은 사진 칸이 들어 있어 통째로 늘이면 사진 아래에 검은 띠가 생긴다.
// 그래서 그림을 세 칸으로 잘라(border-image) 위(사진 칸까지 0~345)와 맨 아래(405~431)는 비율 그대로 두고, 그 사이 흰 종이만 늘인다.
// 위·아래 두께는 그림 줄 수에 폭 비율(158 / 399)을 곱한 값이다. 사진(polaroid.tsx)이 검은 칸(34~333)을 덮는다
const POLAROID_STYLE: CSSProperties = {
  borderStyle: "solid",
  borderColor: "transparent",
  borderWidth: `${u((345 * 158) / 399)} 0 ${u((26 * 158) / 399)}`,
  borderImageSource: "url(/design/paper/polaroid.webp)",
  borderImageSlice: "345 0 26 fill",
};

export function PolaroidSheet() {
  return <span aria-hidden className={SHEET_CLASS} style={POLAROID_STYLE} />;
}

// 메모와 폴라로이드 위 가운데에 붙는 오늘의 자석 (56 × 56, 위로 28px 걸침). 고르는 규칙은 lib/daily-magnets.ts
// 종이를 누르는 자석이라 폴라로이드 사진을 가리더라도 늘 맨 위에 둔다 (z-10. 종이 칸 안에서만 쌓인다)
export function PaperMagnet({ magnet }: { magnet: PlacedMagnet }) {
  return (
    <Image
      src={`/design/magnets/${magnet.file}`}
      alt=""
      width={56}
      height={56}
      unoptimized
      className="absolute left-1/2 z-10 max-w-none object-contain drop-shadow-magnet"
      style={{
        top: u(-28),
        marginLeft: u(-28),
        width: u(56),
        height: u(56),
        transform: `rotate(${magnet.rotate}deg)`,
      }}
    />
  );
}
