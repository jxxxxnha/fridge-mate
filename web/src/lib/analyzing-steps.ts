import type { SourceType } from "@/lib/source-type"

// 분석 중 화면의 걸리는 시간과 단계 목록 (시안 07-1).
// AI 서버는 지금 어느 단계인지 알려 주지 않는다. 그래서 분석을 요청한 뒤 지난 시간으로 넘긴다 (디자인 담당 결정 2026-12-26).
// 시각은 잰 값에 맞췄다 (설계 문서 6-4 시간 제한): 27줄 영수증은 전체 11초(글자 읽기 3초), 식재료 사진은 3~7초.
// 길거나 느린 영수증은 마지막 단계에 머문다. 결과가 먼저 오면 남은 단계를 기다리지 않고 바로 넘어간다.

type Step = {
  label: string
  /** 분석을 요청한 뒤 이 단계로 넘어가는 시각(ms) */
  startsAt: number
}

export const ANALYZING: Record<SourceType, { usualTime: string; steps: readonly Step[] }> = {
  receipt: {
    // 시안은 "보통 10초 안에 끝남"인데 보통 영수증이 11초쯤이라 "안팎"으로 쓴다
    usualTime: "보통 10초 안팎",
    steps: [
      { label: "글자 읽기", startsAt: 0 },
      { label: "음식만 골라내기", startsAt: 4000 },
      { label: "소비기한 추정하기", startsAt: 10000 },
    ],
  },
  // 영수증과 같은 순서를 지나서 같은 값을 쓴다. 실제 캡처로 잰 시각은 아니다 (#250)
  order_capture: {
    usualTime: "보통 10초 안팎",
    steps: [
      { label: "글자 읽기", startsAt: 0 },
      { label: "음식만 골라내기", startsAt: 4000 },
      { label: "소비기한 추정하기", startsAt: 10000 },
    ],
  },
  photo: {
    usualTime: "보통 10초 안에 끝남",
    steps: [
      { label: "사진 살펴보기", startsAt: 0 },
      { label: "재료 찾기", startsAt: 2000 },
      { label: "소비기한 추정하기", startsAt: 5000 },
    ],
  },
}

export type StepState = "done" | "now" | "waiting"

/**
 * 단계 목록의 모양.
 * - current가 null이면 아직 분석 전(사진 올리는 중)이라 모두 기다린다
 * - finished면 결과가 와서 모두 끝난 것이다
 */
export function stepStates(count: number, current: number | null, finished: boolean): StepState[] {
  return Array.from({ length: count }, (_, index) => {
    if (finished) return "done"
    if (current === null || index > current) return "waiting"
    return index < current ? "done" : "now"
  })
}
