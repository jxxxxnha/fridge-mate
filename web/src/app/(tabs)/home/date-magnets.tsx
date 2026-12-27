import Image from "next/image";
import { getHomeDate } from "@/lib/home-dashboard";
import { DATE_TOP, u } from "./door-units";

// 숫자 자석 그림의 크기(가로, 세로). 높이만 정하고 가로는 그림 비율을 따른다 (web/public/design/magnets/numbers)
const NUMBER_SIZES: Record<string, [number, number]> = {
  "0": [347, 371],
  "1": [242, 378],
  "2": [306, 370],
  "3": [296, 376],
  "4": [315, 378],
  "5": [317, 382],
  "6": [324, 379],
  "7": [307, 378],
  "8": [327, 382],
  "9": [312, 379],
};

// 자석 네 자리의 높이, 위아래, 기울기 (시안 01, 왼쪽부터). 달은 앞 두 자리, 날은 뒤 두 자리를 쓴다.
// 한 자리 달·날(1월, 5일)은 그 묶음의 앞자리만 쓴다 (시안 데모 dateMagnets와 같다)
const MONTH_SLOTS = [
  { height: 62, y: 0, rotate: -10 },
  { height: 58, y: -4, rotate: 8 },
];
const DAY_SLOTS = [
  { height: 60, y: 2, rotate: -6 },
  { height: 60, y: -3, rotate: 12 },
];

// 문 위쪽의 오늘 날짜. 월·일 숫자는 자석 그림, 사이의 "월" "일"과 아래 요일은 손글씨다.
// today는 서버가 정한 한국 시간 오늘이다. 메모의 임박 재료와 같은 날짜를 쓴다.
// 자리는 시안 v7 좌표 왼쪽 41, 위 63, 폭 251이다. 문 가운데보다 왼쪽에 두어 오른쪽 아래 장보기 목록 자리를 비운다.
// 날짜가 폭보다 길면 가운데를 지킨 채 양옆으로 넘친다
export function DateMagnets({ today }: { today: string }) {
  const { month, day, weekday } = getHomeDate(today);
  return (
    <div
      role="img"
      aria-label={`${month}월 ${day}일 ${weekday}`}
      className="absolute flex flex-col items-center"
      style={{ left: u(41), top: u(DATE_TOP), width: u(251), gap: u(6) }}
    >
      <div className="flex items-end" style={{ gap: u(4) }}>
        <Digits text={month} slots={MONTH_SLOTS} />
        <Unit>월</Unit>
        <Digits text={day} slots={DAY_SLOTS} />
        <Unit>일</Unit>
      </div>
      {/* "월" "일"은 시안(30)보다 3px 키웠다. 요일은 시안 v7의 27 그대로다 (docs/design/README.md) */}
      <span className="font-hand font-normal text-door-hand" style={{ fontSize: u(27) }}>
        {weekday}
      </span>
    </div>
  );
}

function Digits({ text, slots }: { text: string; slots: typeof MONTH_SLOTS }) {
  return text.split("").map((digit, index) => {
    const [width, height] = NUMBER_SIZES[digit];
    const slot = slots[index];
    return (
      <Image
        key={index}
        src={`/design/magnets/numbers/${digit}.webp`}
        alt=""
        width={width}
        height={height}
        unoptimized
        className="drop-shadow-magnet"
        style={{
          width: "auto",
          height: u(slot.height),
          transform: `translateY(${u(slot.y)}) rotate(${slot.rotate}deg)`,
        }}
      />
    );
  });
}

function Unit({ children }: { children: string }) {
  return (
    <span
      className="font-hand font-normal text-door-hand"
      style={{ fontSize: u(33), margin: `0 ${u(10)} ${u(4)} ${u(4)}` }}
    >
      {children}
    </span>
  );
}
