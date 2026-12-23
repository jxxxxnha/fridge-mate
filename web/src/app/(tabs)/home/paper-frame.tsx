"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { DOOR_CENTER_Y, DOOR_LOW_VAR, MEMO_LOW, u } from "./door-units";

// 문에 메모나 폴라로이드를 붙이는 칸. 시안 좌표(왼쪽, 위, 폭)에 놓고 기울인다.
// 재료 이름이나 레시피 이름이 길면 줄을 넘겨 종이가 아래로 길어진다. 그 아래끝이 [냉장고 열기]·+ 버튼에 닿지 않게
// 두 종이 중 더 내려온 아래끝(--door-low)을 문(fridge-door.tsx)에 알려, 짧은 화면에서는 문 소품 전체가 그만큼 더 줄어든다.
// 손글씨 글꼴이 늦게 와서 줄 수가 바뀌어도 다시 잰다

// 종이마다 잰 아래끝을 문(data-door-stage)에 적어 두는 이름. 둘 중 큰 값을 --door-low로 쓴다
const LOW_KEYS = { memo: "memoLow", polaroid: "polaroidLow" } as const;

// 줄 하나(16~18px)보다 훨씬 작다. 소품 크기가 바뀔 때 생기는 반올림 차이로 값이 오가지 않게 이만큼은 무시한다
const IGNORE = 2;

export function PaperFrame({
  name,
  left,
  top,
  width,
  tilt,
  children,
}: {
  name: keyof typeof LOW_KEYS;
  left: number;
  top: number;
  width: number;
  /** 기울기 (도) */
  tilt: number;
  children: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);

  // 화면에 그리기 전에 재서 소품이 한 번 그려진 뒤 줄어드는 일을 줄인다
  useLayoutEffect(() => {
    const element = frame.current;
    const stage = element?.closest<HTMLElement>("[data-door-stage]");
    if (!element || !stage) return;
    const key = LOW_KEYS[name];
    const angle = (Math.abs(tilt) * Math.PI) / 180;

    const report = () => {
      // offsetWidth·offsetHeight는 기울이기 전 크기다. 시안 1px 길이로 나누면 화면 크기와 상관없는 시안 좌표가 된다
      const unit = element.offsetWidth / width;
      if (unit === 0) return;
      const height = element.offsetHeight / unit;
      // 기울여서 가장 아래로 내려온 모서리까지
      const bottom = top + height / 2 + (width / 2) * Math.sin(angle) + (height / 2) * Math.cos(angle);
      stage.dataset[key] = String(Math.ceil(bottom - DOOR_CENTER_Y));
      tellDoor(stage);
    };

    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => {
      observer.disconnect();
      delete stage.dataset[key];
      tellDoor(stage);
    };
  }, [name, top, width, tilt]);

  return (
    // 기울기(transform)가 쌓임 맥락을 만들어 종이 그림(paper.tsx, -z-10)이 글자와 사진 바로 뒤에 깔린다
    <div
      ref={frame}
      className="absolute"
      style={{ left: u(left), top: u(top), width: u(width), transform: `rotate(${tilt}deg)` }}
    >
      {children}
    </div>
  );
}

// 두 종이의 아래끝 중 큰 값을 문에 알린다. 둘 다 없으면 지워서 기본값(메모 기본 크기, MEMO_LOW)으로 돌아간다
function tellDoor(stage: HTMLElement) {
  const lows = Object.values(LOW_KEYS)
    .map((key) => Number(stage.dataset[key]))
    .filter(Number.isFinite);
  if (lows.length === 0) {
    stage.style.removeProperty(DOOR_LOW_VAR);
    return;
  }
  const low = Math.max(MEMO_LOW, ...lows);
  const current = Number(stage.style.getPropertyValue(DOOR_LOW_VAR)) || MEMO_LOW;
  if (Math.abs(low - current) <= IGNORE) return;
  stage.style.setProperty(DOOR_LOW_VAR, String(low));
}
