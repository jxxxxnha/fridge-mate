import type { CSSProperties, ReactNode } from "react";
import Image from "next/image";
import { ViewSwitch } from "./view-switch";

// 냉장고 안 장면 (DESIGN-4 시안 02). 냉장고 안 그림을 화면에 깔고 그 위에 장(ScenePage)마다 재료와 칸 이름을, 그 위에 [냉장고 | 목록]과 아래 버튼 줄(children)을 놓는다.
// 온보딩을 확인하는 동안(layout.tsx)과 장면(page.tsx)이 같이 써서, 화면이 바뀔 때 덜컹이지 않는다.
//
// 화면 크기 맞추기 (시안 390 × 844)
// - 그림은 홈의 문처럼 화면(폭 최대 480px)을 꽉 채운다. 가로는 --su(시안 1px의 가로 길이), 세로는 --sv로 늘이거나 줄인다.
// - 보통은 --sv = --su라 시안 비율 그대로다. 화면이 짧아 맨 아래 선반(C, 바닥 624)의 재료가 아래 버튼 줄에 닿으면
//   먼저 그림 위쪽(천장)을 화면 위로 밀어 내고(--st), 그래도 모자라면 세로만 줄인다(--sv < --su). 재료 그림은 --sv로 줄여 찌그러지지 않는다.
// - 위끝은 냉동 칸 재료가 [냉장고 | 목록](안전 영역 아래 9~51px)에 가리지 않는 데까지만 민다. 가장 높은 그림은 기울여 놓은 애호박으로
//   윗면이 121이고, 버튼 아래로 4를 띄운다. 121부터 C 선반까지가 503이고, 비워 두는 높이는 위 55와 아래 205를 더한 260이다
// - 장 표시 점(바닥 위 179~187, scene-pager.tsx)과 재료 꼬리표(바닥 아래 10) 사이에 8을 둔다: 187 + 10 + 8 = 205.
//   점은 장이 둘 이상일 때만 보이지만 자리는 늘 비워 둔다. 재료 수가 바뀌어도 그림 크기가 그대로다
// - 탭 바, + 버튼, 아래 버튼 줄, 꼬리표 글자는 줄이지 않는다
const SCENE_STYLE = {
  "--su": "max(calc(min(100vw, 480px) / 390), calc(100dvh / 844))",
  "--sv":
    "min(var(--su), calc((100dvh - 260px - env(safe-area-inset-bottom, 0px) - env(safe-area-inset-top, 0px)) / 503))",
  "--st": "min(0px, calc(100dvh - 205px - env(safe-area-inset-bottom, 0px) - var(--sv) * 624))",
} as CSSProperties;

export function FridgeScene({ children }: { children?: ReactNode }) {
  return (
    <>
      <h1 className="sr-only">내 냉장고</h1>
      <div
        data-fridge-scene
        className="fixed inset-x-0 top-0 mx-auto h-dvh w-full max-w-[480px] overflow-hidden bg-scene-bg leading-[normal] text-door-ink"
        style={SCENE_STYLE}
      >
        {/* 재료를 읽기 전에 먼저 보이는 그림. 읽은 뒤에는 장마다 같은 그림이 이 위를 덮는다 */}
        <ScenePicture preload />
        {children}
        {/* 털기를 하는 동안에는 재료처럼 눌리지 않게 한다 (globals.css의 fm-item과 같다) */}
        <ViewSwitch
          current="scene"
          className="absolute top-[calc(env(safe-area-inset-top,0px)+9px)] right-4 z-10 in-data-scene-phase:pointer-events-none"
        />
      </div>
    </>
  );
}

function ScenePicture({ preload = false }: { preload?: boolean }) {
  return (
    <Image
      src="/design/fridge/interior.webp"
      alt=""
      width={780}
      height={1688}
      preload={preload}
      // 이미 줄여 둔 파일이라 서버에서 다시 줄이지 않는다
      unoptimized
      className="absolute left-1/2 max-w-none -translate-x-1/2"
      style={{ top: "var(--st)", width: "calc(var(--su) * 390)", height: "calc(var(--sv) * 844)" }}
    />
  );
}

/** 냉장고 안 한 장. 그림을 장마다 깔아서 옆으로 넘기면 냉장고가 한 칸씩 넘어간다. 재료 자리(scene-units.ts의 sx)는 이 장의 가운데에서 잰다 */
export function ScenePage({ index, children }: { index: number; children?: ReactNode }) {
  return (
    <div data-scene-page={index} className="relative h-full w-full flex-none snap-start snap-always overflow-hidden">
      <ScenePicture />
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
