"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { DOOR_CENTER_Y, DOOR_LOW_VAR, MEMO_LOW, u } from "./door-units";

// 문 오른쪽에 폴라로이드를 붙이는 칸 (시안 좌표 왼쪽 212, 위 396, 폭 158, 3° 기울임).
// 레시피 이름이 길면 줄을 넘겨 폴라로이드가 아래로 길어진다. 그 아래끝이 [냉장고 열기]·+ 버튼에 닿지 않게
// 아래끝 값(--door-low)을 문(fridge-door.tsx)에 알려, 짧은 화면에서는 문 소품 전체가 그만큼 더 줄어든다.
// 손글씨 글꼴이 늦게 와서 줄 수가 바뀌어도 다시 잰다
const LEFT = 212;
const TOP = 396;
const WIDTH = 158;
const TILT = 3;
// 줄 하나(18px × 1.15)보다 훨씬 작다. 소품 크기가 바뀔 때 생기는 반올림 차이로 값이 오가지 않게 이만큼은 무시한다
const IGNORE = 2;

export function PolaroidFrame({ children }: { children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);

  // 화면에 그리기 전에 재서 소품이 한 번 그려진 뒤 줄어드는 일을 줄인다
  useLayoutEffect(() => {
    const element = frame.current;
    const stage = element?.closest<HTMLElement>("[data-door-stage]");
    if (!element || !stage) return;

    let reported: number | null = null;
    const report = () => {
      // offsetWidth·offsetHeight는 기울이기 전 크기다. 시안 1px 길이로 나누면 화면 크기와 상관없는 시안 좌표가 된다
      const unit = element.offsetWidth / WIDTH;
      if (unit === 0) return;
      const height = element.offsetHeight / unit;
      const angle = (TILT * Math.PI) / 180;
      // 기울여서 가장 아래로 내려온 모서리(오른쪽 아래)까지
      const bottom = TOP + height / 2 + (WIDTH / 2) * Math.sin(angle) + (height / 2) * Math.cos(angle);
      const low = Math.max(MEMO_LOW, Math.ceil(bottom - DOOR_CENTER_Y));
      if (reported !== null && Math.abs(low - reported) <= IGNORE) return;
      reported = low;
      stage.style.setProperty(DOOR_LOW_VAR, String(low));
    };

    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => {
      observer.disconnect();
      stage.style.removeProperty(DOOR_LOW_VAR);
    };
  }, []);

  return (
    // 기울기(transform)가 쌓임 맥락을 만들어 종이 그림(PolaroidSheet, -z-10)이 사진과 글자 바로 뒤에 깔린다
    <div
      ref={frame}
      className="absolute"
      style={{ left: u(LEFT), top: u(TOP), width: u(WIDTH), transform: `rotate(${TILT}deg)` }}
    >
      {children}
    </div>
  );
}
