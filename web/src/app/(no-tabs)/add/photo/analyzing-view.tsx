"use client";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { FlowScreen } from "@/components/flow-screen";
import { ANALYZING, stepStates, type StepState } from "@/lib/analyzing-steps";
import { SOURCE_TYPE_LABELS, type SourceType } from "@/lib/source-type";
import { cn } from "@/lib/utils";

/** 사진을 줄여서 올리는 중(upload), 분석 결과를 기다리는 중(analyze), 결과가 와서 확인 화면으로 넘어가는 중(done) */
export type AnalyzingPhase = "upload" | "analyze" | "done";

// 분석 중 화면 (시안 07-1): 어두운 사진 자리에 찍은 사진과 초록 스캔 선, 아래에 제목과 단계 목록.
// 왼쪽 위 X는 뒤로 가기와 같다. 등록 방식 화면으로 돌아가고, 늦게 온 결과는 버린다 (photo-uploader.tsx의 visitRef).
// 스캔 선이 움직이는 것은 Layer 3에서 정한다. 지금은 가운데에 멈춰 있다.
export function AnalyzingView({
  sourceType,
  photo,
  phase,
}: {
  sourceType: SourceType;
  /** 찍은 사진의 blob 주소. 사진을 줄이는 동안에는 없다 */
  photo?: string;
  phase: AnalyzingPhase;
}) {
  const label = SOURCE_TYPE_LABELS[sourceType];
  const { usualTime, steps } = ANALYZING[sourceType];
  const current = useTimedStep(sourceType, phase === "analyze");
  const states = stepStates(steps.length, phase === "upload" ? null : current, phase === "done");

  return (
    <FlowScreen title={label} icon="close" fallback="/add">
      <div className="flex flex-1 flex-col gap-6 px-4 pt-2 pb-7">
        <div className="relative max-h-100 min-h-40 flex-1 rounded-sm bg-finder">
          {photo && (
            <div className="absolute inset-6 flex justify-center">
              {/* 높이를 채우고 폭은 사진 비율을 따른다. 스캔 선이 사진 폭과 같아진다 */}
              <div className="relative h-full max-w-full">
                {/* 화면에서 방금 만든 blob 주소라 next/image를 쓰지 않는다 */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photo} alt="" className="h-full max-w-full object-contain drop-shadow-shot" />
                <span aria-hidden className="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 bg-main shadow-scan" />
              </div>
            </div>
          )}
        </div>

        <div className="px-1">
          {/* 단계는 지난 시간으로 짐작한 것이라 화면 읽기 프로그램에는 바뀔 때마다 알리지 않는다. 제목만 알린다 */}
          <div role="status">
            <h2 className="text-[22px] font-extrabold">{phase === "upload" ? "사진 올리는 중" : `${label} 읽는 중`}</h2>
            <p className="mt-1 text-sm text-ink-sub">{usualTime}</p>
          </div>
          <ol className="mt-4">
            {steps.map((step, index) => (
              <li
                key={step.label}
                aria-current={states[index] === "now" ? "step" : undefined}
                className={cn(
                  "flex min-h-8.5 items-center gap-2.5 text-[15px]",
                  states[index] === "done" && "font-medium",
                  states[index] === "now" && "font-bold",
                  states[index] === "waiting" && "text-ink-sub",
                )}
              >
                <StepMark state={states[index]} />
                {step.label}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </FlowScreen>
  );
}

function StepMark({ state }: { state: StepState }) {
  if (state === "done") {
    return (
      <span className="flex size-5.5 shrink-0 items-center justify-center rounded-full bg-main text-main-foreground">
        <Check aria-label="끝남" className="size-3.5" strokeWidth={3} />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        "size-5.5 shrink-0 rounded-full",
        state === "now" ? "border-[2.5px] border-main/25 border-t-main motion-safe:animate-spin" : "border-2 border-line-strong",
      )}
    />
  );
}

/** 분석을 요청한 뒤 지난 시간으로 몇 번째 단계인지 센다. running이 켜질 때 첫 단계부터 시작한다 */
function useTimedStep(sourceType: SourceType, running: boolean): number {
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (!running) return;
    const timers = ANALYZING[sourceType].steps.map(({ startsAt }, index) =>
      window.setTimeout(() => setStep(index), startsAt),
    );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [sourceType, running]);

  return step;
}
