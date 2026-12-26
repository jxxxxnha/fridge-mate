"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import Image from "next/image";
import { InstallGuideSheet } from "./install-guide-sheet";

// 로그인 화면 위쪽 그림 (시안 11). 재료 일곱 가지가 빈 접시에 떨어지고, 연기가 걷히면 된장찌개가 된다. 6초마다 처음부터 되풀이한다.
// 여기서는 자리와 크기만 정한다. 숫자는 시안(390 × 844) 좌표 그대로다. 시간과 곡선은 globals.css의 lm-*에 있다.
// - 그림을 다 받고, 홈 화면 추가 안내가 떠 있지 않을 때 시작한다. 그 전에는 빈 접시로 기다린다
// - 휴대폰에서 동작 줄이기를 켠 사람에게는 완성된 된장찌개만 보인다 (globals.css)
// - 화면이 짧으면 접시와 재료가 함께 작아진다. 카드 두 장은 글자가 있어서 줄이지 않는다
// 꾸미는 그림이라 화면 읽기에는 읽히지 않는다. 카드의 재료와 레시피도 그림의 일부인 견본이다.

/** 시안에서 이 그림이 차지하는 크기. 높이는 화면 844에서 아래 판 368을 뺀 것이다 */
const WIDTH = 390;
const HEIGHT = 476;

/** 시안 1px을 지금 화면에 맞춘 길이. 그림 자리에 다 들어가는 가장 큰 값이다 */
const UNIT = { "--u": `min(100cqw / ${WIDTH}, 100cqh / ${HEIGHT})` } as CSSProperties;

function u(n: number): string {
  return `calc(var(--u) * ${n})`;
}

function box(x: number, y: number, size: number): CSSProperties {
  return { left: u(x), top: u(y), width: u(size), height: u(size) };
}

/** 움직이는 거리를 자기 크기에 대한 비율로 바꾼다. 화면에 맞춰 크기가 달라져도 시안과 같은 모양으로 움직인다 */
function ratio(distance: number, size: number): string {
  return `${((distance / size) * 100).toFixed(2)}%`;
}

type Ingredient = {
  file: string;
  x: number;
  y: number;
  size: number;
  /** 접시에 놓인 기울기 */
  tilt: number;
  /** 떨어지기 시작하는 자리(놓일 자리에서 잰 거리)와 그때의 기울기 */
  from: { x: number; y: number; tilt: number };
  /** 연기 속에서 사라지며 모이는 쪽 */
  to: { x: number; y: number };
};

/** 떨어지는 순서대로 적는다 */
const INGREDIENTS: Ingredient[] = [
  { file: "potato", x: 78, y: 139, size: 118, tilt: -14, from: { x: -157, y: -170, tilt: 64 }, to: { x: 20, y: 18 } },
  { file: "onion", x: 201, y: 146, size: 112, tilt: 10, from: { x: 167, y: -159, tilt: 76 }, to: { x: -22, y: 17 } },
  { file: "zucchini", x: 120, y: 185, size: 190, tilt: -18, from: { x: 75, y: 82, tilt: -91 }, to: { x: -7, y: -10 } },
  { file: "tofu", x: 85, y: 232, size: 132, tilt: 8, from: { x: -127, y: 108, tilt: -47 }, to: { x: 15, y: -17 } },
  { file: "red-chili", x: 170, y: 220, size: 165, tilt: 40, from: { x: 157, y: 110, tilt: -36 }, to: { x: -20, y: -18 } },
  { file: "garlic", x: 156, y: 193, size: 70, tilt: -8, from: { x: -20, y: -138, tilt: -49 }, to: { x: 1, y: 8 } },
  { file: "green-onion", x: 29, y: 86, size: 340, tilt: 0, from: { x: 46, y: 39, tilt: 57 }, to: { x: -1, y: -2 } },
];

/** 재료 그림 파일의 둘레 여백. 그림자와 흐린 가장자리가 잘리지 않게 그림에 넣어 두었다 */
const INGREDIENT_PAD = 22;

/** 연기 한 뭉치: 자리, 크기, 부풀 때와 걷힐 때 움직이는 거리 */
const PUFFS = [
  { x: 45, y: 100, size: 300, swell: [0, -6], clear: [0, -34] },
  { x: 21, y: 96, size: 208, swell: [-10, -14], clear: [-42, -64] },
  { x: 165, y: 100, size: 208, swell: [11, -13], clear: [44, -62] },
  { x: 25, y: 208, size: 208, swell: [-10, 3], clear: [-40, 3] },
  { x: 161, y: 210, size: 208, swell: [10, 4], clear: [42, 4] },
  { x: 103, y: 62, size: 184, swell: [0, -20], clear: [0, -92] },
  { x: 3, y: 170, size: 176, swell: [-16, -5], clear: [-62, -29] },
  { x: 211, y: 168, size: 180, swell: [16, -5], clear: [64, -29] },
  { x: 109, y: 258, size: 184, swell: [1, 9], clear: [4, 26] },
  { x: 253, y: 56, size: 160, swell: [21, -23], clear: [83, -102] },
  { x: -25, y: 284, size: 164, swell: [-21, 11], clear: [-83, 36] },
];

/** 연기 그림 파일(256px)에서 뭉치는 208px이고, 둘레 24px은 흐린 가장자리다 */
const PUFF_PAD = 24 / 208;

/** 접시 가운데에서 튀는 부스러기: 크기와 튀는 거리 */
const CRUMBS = [
  { size: 10, x: 126, y: 39 },
  { size: 10, x: 85, y: 113 },
  { size: 6, x: 2, y: 126 },
  { size: 10, x: -87, y: 124 },
  { size: 10, x: -158, y: 54 },
  { size: 6, x: -143, y: -44 },
  { size: 6, x: -101, y: -135 },
  { size: 6, x: -2, y: -148 },
  { size: 6, x: 77, y: -110 },
  { size: 10, x: 139, y: -47 },
];

export function LoginStage() {
  const stageRef = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [guideDone, setGuideDone] = useState(false);

  // 받는 중에 시작하면 재료가 빠진 채로 떨어진다. 못 받은 그림이 있으면 그 그림만 빼고 시작한다
  useEffect(() => {
    let left = false;
    const images = Array.from(stageRef.current?.querySelectorAll("img") ?? []);
    Promise.allSettled(images.map((image) => image.decode())).then(() => {
      if (!left) setLoaded(true);
    });
    return () => {
      left = true;
    };
  }, []);

  return (
    <>
      <div
        ref={stageRef}
        aria-hidden
        data-login-playing={(loaded && guideDone) || undefined}
        className="relative min-h-44 flex-1"
      >
        {/* 크기를 재는 상자를 따로 둔다. 남은 높이만큼 늘어나는 상자(flex-1)에서 바로 재면 크롬이 높이를 0으로 본다 */}
        <div className="absolute inset-0 [container-type:size]" style={UNIT}>
          <div
            className="absolute top-1/2 left-1/2 -translate-1/2"
            style={{ width: u(WIDTH), height: u(HEIGHT) }}
          >
            <div className="lm-plate" style={box(55, 110, 280)}>
              {/* 240 × 234 크기의 그림. 파일에는 그림자가 잘리지 않게 둘레 60px이 더 있다 */}
              <StageImage
                src="doenjang-jjigae"
                className="lm-dish"
                style={{ left: u(-40), top: u(-37), width: u(360), height: u(354) }}
              />
            </div>
            {INGREDIENTS.map((ingredient, index) => (
              <FallingIngredient key={ingredient.file} ingredient={ingredient} index={index} />
            ))}
            {PUFFS.map(({ x, y, size, swell, clear }, index) => {
              const pad = size * PUFF_PAD;
              const full = size + 2 * pad;
              return (
                <StageImage
                  key={index}
                  src="puff"
                  className="lm-puff"
                  style={
                    {
                      ...box(x - pad, y - pad, full),
                      "--x1": ratio(swell[0], full),
                      "--y1": ratio(swell[1], full),
                      "--x2": ratio(clear[0], full),
                      "--y2": ratio(clear[1], full),
                      "--delay": `${index * 12}ms`,
                    } as CSSProperties
                  }
                />
              );
            })}
            {CRUMBS.map(({ size, x, y }, index) => (
              <span
                key={index}
                className="lm-crumb"
                style={
                  {
                    ...box(195 - size / 2, 250 - size / 2, size),
                    "--x1": ratio(x, size),
                    "--y1": ratio(y, size),
                  } as CSSProperties
                }
              />
            ))}
          </div>
          {/* 카드는 화면 양옆에서 20px 떨어뜨린다. 세로 자리는 시안의 위 56, 아래 462를 가운데(238)에서 잰 것이다 */}
          <div
            className="lm-card lm-card-first left-5 flex items-center gap-2.5 py-2.5 pr-3.5 pl-2.5"
            style={{ top: `calc(50% - ${u(182)})` }}
          >
            <Image
              src="/ingredients/tofu.webp"
              alt=""
              width={40}
              height={40}
              unoptimized
              loading="eager"
              className="size-10 -rotate-8 object-contain drop-shadow-photo"
            />
            <div className="flex flex-col gap-0.5">
              <span className="text-sm font-semibold">두부</span>
              <span className="text-xs font-semibold text-warn">오늘까지</span>
            </div>
          </div>
          <div
            className="lm-card lm-card-last right-5 flex flex-col gap-1 px-3.5 py-3"
            style={{ bottom: `calc(50% - ${u(224)})` }}
          >
            <span className="text-xs text-ink-sub">추천 레시피</span>
            <span className="text-[15px] font-bold">두부 된장찌개</span>
            <span className="text-xs font-semibold text-main">임박 재료 2개 활용</span>
          </div>
        </div>
      </div>
      <InstallGuideSheet onDoneChange={setGuideDone} />
    </>
  );
}

// 움직임을 세 겹으로 나눈다: 바깥은 연기 속으로 사라지고, 안쪽은 떨어지고, 그림 둘은 흐린 것에서 또렷한 것으로 바뀐다.
// 흐림을 직접 움직이면 휴대폰이 버거워서, 흐린 그림을 따로 두고 투명도만 바꾼다 (DESIGN.md 5장)
function FallingIngredient({ ingredient, index }: { ingredient: Ingredient; index: number }) {
  const { file, x, y, size, tilt, from, to } = ingredient;
  const full = size + 2 * INGREDIENT_PAD;
  const image = box(-INGREDIENT_PAD, -INGREDIENT_PAD, full);
  return (
    <div
      className="lm-item"
      style={
        {
          ...box(x, y, size),
          "--x1": ratio(to.x, size),
          "--y1": ratio(to.y, size),
        } as CSSProperties
      }
    >
      <div
        className="lm-fall"
        style={
          {
            "--x0": ratio(from.x, size),
            "--y0": ratio(from.y, size),
            "--tilt0": `${from.tilt}deg`,
            "--tilt": `${tilt}deg`,
            "--delay": `${80 + index * 200}ms`,
          } as CSSProperties
        }
      >
        <StageImage src={file} className="lm-sharp" style={image} />
        <StageImage src={`${file}-blur`} className="lm-blur" style={image} />
      </div>
    </div>
  );
}

function StageImage({ src, className, style }: { src: string; className: string; style: CSSProperties }) {
  return (
    <Image
      src={`/design/login/${src}.webp`}
      alt=""
      width={256}
      height={256}
      // 이미 줄여 둔 파일이라 서버에서 다시 줄이지 않는다
      unoptimized
      loading="eager"
      // 느린 인터넷에서 그림보다 로그인 버튼이 먼저 준비되게 한다
      fetchPriority="low"
      className={className}
      style={style}
    />
  );
}
