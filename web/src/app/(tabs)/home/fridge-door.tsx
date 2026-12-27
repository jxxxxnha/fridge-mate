import type { CSSProperties, ReactNode } from "react";
import Image from "next/image";
import { BUTTON_LIFT, DATE_RISE, DOOR_LOW_VAR, MEMO_LOW, u } from "./door-units";
import { OpenFridgeButton } from "./open-fridge-button";

// 홈의 닫힌 냉장고 문 (DESIGN-4 시안 01). 문 그림을 화면에 깔고 그 위에 날짜 자석, 메모, 폴라로이드(children)를 붙인다.
// 온보딩을 확인하는 동안(layout.tsx)과 홈(page.tsx)이 같이 써서, 화면이 바뀔 때 덜컹이지 않는다.
//
// 화면 크기 맞추기
// - 문 그림은 화면(폭 최대 480px)을 꽉 채운다. 화면 비율이 시안(390 × 844)과 다르면 넘치는 쪽을 가운데 기준으로 자른다.
// - 날짜 자석, 메모, 폴라로이드는 시안 좌표 그대로 두고 --u(시안 1px의 길이, door-units.ts의 u())만큼 늘이거나 줄여 가운데에 둔다.
//   --u는 보통 문 그림과 같은 비율이라 소품이 그림의 문 칸에 시안과 같게 붙는다 (아래 STAGE_UNIT 첫 줄).
//   화면이 아주 짧거나 좁을 때만 소품을 더 줄여 버튼과 겹치거나 화면 밖으로 나가지 않게 한다 (둘째·셋째·넷째 줄).
// - 글자도 같이 커지고 줄어든다. [냉장고 열기], + 버튼, 탭 바는 줄이지 않고 화면 바닥에 둔다.
// 문은 화면에 고정해서 스크롤되지 않는다. 탭 바와 버튼(z-10)이 문 아래쪽을 덮는다
const STAGE_UNIT = [
  // 문 그림이 화면을 꽉 채우는 비율 (object-cover와 같은 계산)
  "max(calc(min(100vw, 480px) / 390), calc(100dvh / 844))",
  // 짧은 화면: 소품 아래끝이 버튼보다 8px 위에 오게. 버튼 위끝은 + 버튼(바닥에서 탭 바 65 + 16 + 56)과
  // [냉장고 열기](바닥 위 24 + 올린 길이 + 52, open-fridge-button.tsx) 중 높은 쪽이다.
  // 아래끝(시안 가운데에서 잰 거리)은 보통 메모(181)이고, 재료·레시피 이름이 길어 메모나 폴라로이드가 더 내려오면 paper-frame.tsx가 바꾼다.
  // 탭 바를 숨긴 처음 홈도 같은 값을 써서, 탭 바가 다시 보일 때 소품 크기가 바뀌지 않는다
  `calc((100dvh - 2 * max(145px, 84px + ${BUTTON_LIFT}) - 2 * env(safe-area-inset-bottom, 0px)) / calc(2 * var(${DOOR_LOW_VAR}, ${MEMO_LOW})))`,
  // 좁은 화면: 메모 왼쪽끝과 폴라로이드 오른쪽끝(시안 가운데에서 180)이 화면 안 4px에 들어오게
  "calc((min(100vw, 480px) - 8px) / 360)",
  // 짧은 화면: 날짜 자석 위끝(시안 가운데에서 위로 DATE_RISE)이 상태 표시줄 아래 8px 안에 들어오게.
  // 문 그림은 위아래가 잘려도 날짜는 잘리지 않는다 (375 × 667에서 소품이 0.96배 대신 0.89배)
  `calc((50dvh - 8px - env(safe-area-inset-top, 0px)) / ${DATE_RISE})`,
];
const STAGE_STYLE = { "--u": `min(${STAGE_UNIT.join(", ")})` } as CSSProperties;

export function FridgeDoor({ children }: { children?: ReactNode }) {
  return (
    <>
      <h1 className="sr-only">홈</h1>
      <div
        data-door-stage
        className="fixed inset-x-0 top-0 mx-auto h-dvh w-full max-w-[480px] overflow-hidden bg-door-bg leading-[normal] text-door-ink"
        style={STAGE_STYLE}
      >
        {/* 그림은 3배 화면에서도 흐리지 않게 1170 × 2532로 둔다 (냉장고 안 그림과 같다). 문 틈 가운데가 시안 344다 (lib/door-opening.ts) */}
        <Image
          src="/design/fridge/door-closed.webp"
          alt=""
          fill
          preload
          // 이미 줄여 둔 파일이라 서버에서 다시 줄이지 않는다
          unoptimized
          sizes="480px"
          className="object-cover"
        />
        <div
          className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
          style={{ width: u(390), height: u(844) }}
        >
          {children}
        </div>
      </div>
      <OpenFridgeButton />
    </>
  );
}
