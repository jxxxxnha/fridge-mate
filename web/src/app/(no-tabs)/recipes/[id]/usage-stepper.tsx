"use client";

import { useRef, useState, type ReactNode } from "react";
import { Minus, Plus } from "lucide-react";
import { cn } from "cn";
import { formatAmount, formatCookingAmount, parseUsage, stepAmount } from "@/lib/cooking-amount";

// 사용량 확인 창의 [−] 양 [+] (시안 09-2). 0과 보유량 사이에서만 움직인다.
// 숫자를 누르면 그 자리에서 직접 넣는다. 입력 칸은 늘 숫자 위에 투명하게 있다가 누르면 보인다.
// 누른 뒤에 칸을 새로 만들면 아이폰에서 키보드가 올라오지 않는다.
export function UsageStepper({
  name,
  unit,
  value,
  held,
  step,
  onChange,
}: {
  name: string;
  unit: string;
  value: number;
  held: number;
  step: number;
  onChange: (value: number) => void;
}) {
  /** 직접 넣는 중인 글자. 넣는 중이 아니면 null */
  const [draft, setDraft] = useState<string | null>(null);
  /** 직접 넣기 전의 양. 칸을 비우거나 숫자가 아닌 글자를 넣으면 이 값으로 돌아간다 */
  const before = useRef(value);

  function move(direction: 1 | -1) {
    const next = stepAmount(value, direction, step, held);
    before.current = next;
    // 입력 칸에 포커스가 남아 있어도(아이폰은 버튼을 눌러도 남는다) 칸이 새 값을 보여 주게 한다
    setDraft(null);
    onChange(next);
  }

  return (
    <div role="group" aria-label={`${name} 사용량`} className="relative shrink-0">
      <div className="flex h-11 items-center rounded-sm border border-line-strong bg-background has-[input:focus]:border-main">
        <StepButton
          label={`${name} 줄이기`}
          disabled={value <= 0}
          onClick={() => move(-1)}
        >
          <Minus aria-hidden className="size-4.5" />
        </StepButton>
        <div className="group relative flex h-full min-w-14 items-center justify-center">
          <span
            aria-hidden
            className={cn(
              "px-0.5 text-[15px] font-bold whitespace-nowrap tabular-nums group-focus-within:invisible",
              value === 0 && "text-ink-muted",
            )}
          >
            {formatAmount(value, unit)}
          </span>
          <input
            aria-label={`${name} 사용량 직접 입력 (${unit})`}
            inputMode="decimal"
            autoComplete="off"
            enterKeyHint="done"
            value={draft ?? formatCookingAmount(value)}
            onFocus={(event) => {
              before.current = value;
              event.currentTarget.select();
            }}
            // 치는 즉시 반영한다. 칸을 벗어날 때 반영하면, 치던 채로 저장을 눌렀을 때 전의 값이 저장될 수 있다
            onChange={(event) => {
              setDraft(event.target.value);
              onChange(parseUsage(event.target.value, held) ?? before.current);
            }}
            onBlur={() => setDraft(null)}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
            className="absolute inset-0 w-full bg-transparent text-center text-base font-bold text-ink tabular-nums opacity-0 outline-none focus:opacity-100"
          />
        </div>
        <StepButton
          label={`${name} 늘리기`}
          disabled={value >= held}
          onClick={() => move(1)}
        >
          <Plus aria-hidden className="size-4.5" />
        </StepButton>
      </div>
      {/* 줄 높이가 바뀌어 누르던 버튼이 밀리지 않게 칸 아래 빈자리에 띄운다 */}
      <p
        aria-live="polite"
        className={cn(
          "absolute top-full right-0 text-[11px] leading-4 font-semibold whitespace-nowrap",
          value === 0 ? "text-ink-sub" : "text-main",
        )}
      >
        {value === 0 ? "안 씀" : value >= held ? "보유량 전부 사용" : null}
      </p>
    </div>
  );
}

function StepButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      // disabled로 끄면 끝까지 누른 순간 포커스가 사라져 키보드로 반대쪽 버튼을 찾아가기 어렵다
      aria-disabled={disabled}
      onClick={() => {
        if (!disabled) onClick();
      }}
      className="flex size-11 shrink-0 items-center justify-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-main active:bg-muted aria-disabled:opacity-30 aria-disabled:active:bg-transparent"
    >
      {children}
    </button>
  );
}
