import type { CSSProperties, ReactNode } from "react";
import Image from "next/image";
import { cn } from "cn";
import { ShoppingButton } from "./shopping-button";
import { ViewSwitch } from "./view-switch";

// 냉장고 안 장면 (DESIGN-4 시안 02)과 실온 칸 장면 (시안 02-4). 배경 그림을 화면에 깔고 그 위에 장(ScenePage)마다 재료와 칸 이름을,
// 그 위에 [냉장고 | 실온 | 목록]과 아래 버튼 줄(children)을 놓는다.
// 온보딩을 확인하는 동안(layout.tsx)과 장면(page.tsx, room/page.tsx)이 같이 써서, 화면이 바뀔 때 덜컹이지 않는다.
//
// 화면 크기 맞추기 (시안 390 × 844)
// - 그림은 홈의 문처럼 화면(폭 최대 480px)을 꽉 채운다. 가로는 --su(시안 1px의 가로 길이), 세로는 --sv로 늘이거나 줄인다.
// - 보통은 --sv = --su라 시안 비율 그대로다. 화면이 짧아 맨 아래 선반(C, 바닥 624)의 재료가 아래 버튼 줄에 닿으면
//   먼저 그림 위쪽(천장)을 화면 위로 밀어 내고(--st), 그래도 모자라면 세로만 줄인다(--sv < --su). 재료 그림은 --sv로 줄여 찌그러지지 않는다.
// - 위끝은 냉동 칸 재료가 [냉장고 | 실온 | 목록](안전 영역 아래 9~51px)에 가리지 않는 데까지만 민다. 냉장고 안에서 가장 높은 그림은 기울여 놓은 애호박으로
//   윗면이 121이고, 버튼 아래로 4를 띄운다. 121부터 C 선반까지가 503이고, 비워 두는 높이는 위 55와 아래 205를 더한 260이다
// - 장 표시 점(바닥 위 179~187, scene-pager.tsx)과 재료 꼬리표(바닥 아래 10) 사이에 8을 둔다: 187 + 10 + 8 = 205.
//   점은 장이 둘 이상일 때만 보이지만 자리는 늘 비워 둔다. 재료 수가 바뀌어도 그림 크기가 그대로다
// - 실온 칸은 맨 아래 선반의 철망(바닥 672)이 점과 개수 줄에 겹치지 않게 한다: 점 위끝 187에서 4를 띄운 191.
//   맨 위 선반 재료의 윗면은 냉장고 안과 비슷한 119라, 119부터 672까지가 553이고 비워 두는 높이는 55 + 191 = 246이다
// - 탭 바, + 버튼, 아래 버튼 줄, 꼬리표 글자는 줄이지 않는다
export type ScenePlace = "fridge" | "room";

const SCENE_WIDTH_UNIT = "max(calc(min(100vw, 480px) / 390), calc(100dvh / 844))";
const SCENES = {
  fridge: {
    title: "내 냉장고",
    picture: "/design/fridge/interior.webp",
    background: "bg-scene-bg",
    style: {
      "--su": SCENE_WIDTH_UNIT,
      "--sv":
        "min(var(--su), calc((100dvh - 260px - env(safe-area-inset-bottom, 0px) - env(safe-area-inset-top, 0px)) / 503))",
      "--st": "min(0px, calc(100dvh - 205px - env(safe-area-inset-bottom, 0px) - var(--sv) * 624))",
    } as CSSProperties,
  },
  room: {
    title: "실온 재료",
    picture: "/design/fridge/room.webp",
    background: "bg-scene-room-bg",
    style: {
      "--su": SCENE_WIDTH_UNIT,
      "--sv":
        "min(var(--su), calc((100dvh - 246px - env(safe-area-inset-bottom, 0px) - env(safe-area-inset-top, 0px)) / 553))",
      "--st": "min(0px, calc(100dvh - 191px - env(safe-area-inset-bottom, 0px) - var(--sv) * 672))",
    } as CSSProperties,
  },
} as const;

export function FridgeScene({ place, children }: { place: ScenePlace; children?: ReactNode }) {
  const { title, background, style } = SCENES[place];
  return (
    <>
      <h1 className="sr-only">{title}</h1>
      <div
        data-fridge-scene
        className={cn(
          "fixed inset-x-0 top-0 mx-auto h-dvh w-full max-w-[480px] overflow-hidden leading-[normal] text-door-ink",
          background,
        )}
        style={style}
      >
        {/* 재료를 읽기 전에 먼저 보이는 그림. 읽은 뒤에는 장마다 같은 그림이 이 위를 덮는다 */}
        <ScenePicture place={place} preload />
        {children}
        {/* 털기를 하는 동안에는 재료처럼 눌리지 않게 한다 (globals.css의 fm-item과 같다) */}
        <ShoppingButton
          from={place}
          className="absolute top-[calc(env(safe-area-inset-top,0px)+9px)] left-4 z-10 in-data-scene-phase:pointer-events-none"
        />
        <ViewSwitch
          current={place}
          className="absolute top-[calc(env(safe-area-inset-top,0px)+9px)] right-4 z-10 in-data-scene-phase:pointer-events-none"
        />
      </div>
    </>
  );
}

// 그림은 3배 화면에서도 흐리지 않게 1170 × 2532로 둔다
function ScenePicture({ place, preload = false }: { place: ScenePlace; preload?: boolean }) {
  return (
    <Image
      src={SCENES[place].picture}
      alt=""
      width={1170}
      height={2532}
      preload={preload}
      // 이미 줄여 둔 파일이라 서버에서 다시 줄이지 않는다
      unoptimized
      className="absolute left-1/2 max-w-none -translate-x-1/2"
      style={{ top: "var(--st)", width: "calc(var(--su) * 390)", height: "calc(var(--sv) * 844)" }}
    />
  );
}

/** 장면 한 장. 그림을 장마다 깔아서 옆으로 넘기면 냉장고(실온 칸은 선반)가 한 칸씩 넘어간다. 재료 자리(scene-units.ts의 sx)는 이 장의 가운데에서 잰다 */
export function ScenePage({ index, place, children }: { index: number; place: ScenePlace; children?: ReactNode }) {
  return (
    <div data-scene-page={index} className="relative h-full w-full flex-none snap-start snap-always overflow-hidden">
      <ScenePicture place={place} />
      {children}
    </div>
  );
}

/** 재료를 읽는 동안. 그림만 먼저 보이고 칸 이름, 재료, 아래 버튼 줄은 읽은 뒤에 뜬다 */
export function SceneLoading() {
  return (
    <p role="status" className="sr-only">
      불러오는 중
    </p>
  );
}
