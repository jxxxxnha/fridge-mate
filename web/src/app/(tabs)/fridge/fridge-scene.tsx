import type { CSSProperties, ReactNode } from "react";
import Image from "next/image";

// 냉장고 안 장면 (DESIGN-4 시안 02). 냉장고 안 그림을 화면에 깔고 그 위에 재료, 칸 이름, 아래 버튼 줄(children)을 놓는다.
// 온보딩을 확인하는 동안(layout.tsx)과 장면(page.tsx)이 같이 써서, 화면이 바뀔 때 덜컹이지 않는다.
//
// 화면 크기 맞추기 (시안 390 × 844)
// - 그림은 홈의 문처럼 화면(폭 최대 480px)을 꽉 채운다. 가로는 --su(시안 1px의 가로 길이), 세로는 --sv로 늘이거나 줄인다.
// - 보통은 --sv = --su라 시안 비율 그대로다. 화면이 짧아 맨 아래 선반(C, 바닥 624)의 재료가 아래 버튼 줄에 닿으면
//   먼저 그림 위쪽(천장)을 화면 위로 밀어 내고(--st), 그래도 모자라면 세로만 줄인다(--sv < --su). 재료 그림은 --sv로 줄여 찌그러지지 않는다.
// - 위끝은 냉동 칸 이름(84)이 화면 위 안전 영역 아래 8px에 오는 데까지만 민다. 칸 이름부터 C 선반까지가 540이다.
// - 아래 버튼 줄(개수 줄 위끝 175)과 재료 꼬리표(바닥 아래 10) 사이에 8을 둔다: 175 + 10 + 8 = 193.
// - 탭 바, + 버튼, 아래 버튼 줄, 꼬리표 글자는 줄이지 않는다
const SCENE_STYLE = {
  "--su": "max(calc(min(100vw, 480px) / 390), calc(100dvh / 844))",
  "--sv":
    "min(var(--su), calc((100dvh - 201px - env(safe-area-inset-bottom, 0px) - env(safe-area-inset-top, 0px)) / 540))",
  "--st": "min(0px, calc(100dvh - 193px - env(safe-area-inset-bottom, 0px) - var(--sv) * 624))",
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
        <Image
          src="/design/fridge/interior.webp"
          alt=""
          width={780}
          height={1688}
          preload
          // 이미 줄여 둔 파일이라 서버에서 다시 줄이지 않는다
          unoptimized
          className="absolute left-1/2 max-w-none -translate-x-1/2"
          style={{ top: "var(--st)", width: "calc(var(--su) * 390)", height: "calc(var(--sv) * 844)" }}
        />
        {children}
      </div>
    </>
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
