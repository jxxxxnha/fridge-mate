import { cn } from "cn";

// 시안을 입힌 입력 화면의 공통 모양 (DESIGN-2, DESIGN-3). 직접 입력과 재료 상세가 같이 쓴다.

/** 칸 이름 */
export const LABEL = "text-[13px] font-semibold text-ink-sub";

/** 포커스 테두리. 재료 검색 입력과 같다 */
export const FOCUS = "focus-visible:border-main focus-visible:ring-[0.5px] focus-visible:ring-main";

/** 입력 칸 */
export const FIELD = cn(
  "h-11 rounded-sm border-line-strong bg-background text-ink dark:bg-background",
  FOCUS,
  "aria-invalid:border-warn aria-invalid:ring-[0.5px] aria-invalid:ring-warn",
);

/** 하나를 고르는 버튼 (보관 위치, 단위). 안에 radio를 넣은 label에 쓴다. 고른 것은 옅은 초록 바탕에 초록 테두리다 */
export const CHOICE =
  "flex h-11 items-center justify-center rounded-sm border border-line-strong bg-background text-base text-ink active:bg-muted has-checked:border-main has-checked:bg-main-tint has-checked:font-bold has-focus-visible:ring-2 has-focus-visible:ring-main";
