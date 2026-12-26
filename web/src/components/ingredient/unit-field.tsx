"use client";

import { useState } from "react";
import { cn } from "cn";
import { ChevronDown, ChevronUp } from "lucide-react";
import { CHOICE, LABEL } from "@/components/form-styles";
import { UNITS, type Unit } from "@/lib/units";

/**
 * 단위 고르기. 직접 입력, 인식 결과 확인, 재료 상세가 같이 쓴다.
 * 이 재료에 흔한 단위(suggested-units.ts)를 먼저 보여 주고, [기타]로 단위 목록 전체를 열고 [접기]로 닫는다.
 * 재료가 바뀌면 다시 접히도록 쓰는 쪽에서 key를 재료마다 바꾼다.
 */
export function UnitField({
  name,
  units,
  value,
  onChange,
  errorId,
  error,
}: {
  /** radio 묶음 이름. 폼으로 저장하는 화면에서는 보낼 칸 이름이다 */
  name: string;
  /** 먼저 보여 줄 흔한 단위 (suggestedUnits) */
  units: readonly Unit[];
  /** 고른 단위. 단위 목록에 없는 값이면 아무것도 고르지 않은 모양이다 */
  value: Unit | null;
  onChange: (unit: Unit) => void;
  errorId: string;
  error?: string;
}) {
  const [showAll, setShowAll] = useState(false);
  // 접었을 때 보이는 단위: 흔한 단위 + [기타]에서 고른 단위. 고른 단위가 접으면서 사라지지 않게 한다
  const shortUnits = value === null || units.includes(value) ? units : [...units, value];

  return (
    <fieldset aria-describedby={error ? errorId : undefined} className="flex min-w-0 flex-col gap-2">
      <legend className={cn("mb-2", LABEL)}>단위</legend>
      {/*
        접었을 때 [기타]까지 셋 이하면 보관 위치와 같은 3칸이다.
        그보다 많으면 4칸이고 다음 줄로 가서 375px에서도 좁아지지 않는다
      */}
      <div className={cn("grid gap-2", !showAll && shortUnits.length < 3 ? "grid-cols-3" : "grid-cols-4")}>
        {(showAll ? UNITS : shortUnits).map((unit) => (
          <label key={unit} className={CHOICE}>
            <input
              type="radio"
              name={name}
              value={unit}
              checked={value === unit}
              onChange={() => onChange(unit)}
              className="sr-only"
            />
            {unit}
          </label>
        ))}
        <button
          type="button"
          aria-expanded={showAll}
          onClick={() => setShowAll((open) => !open)}
          className={cn(CHOICE, "gap-1", showAll && "col-span-4")}
        >
          {showAll ? "접기" : "기타"}
          {showAll ? (
            <ChevronUp aria-hidden className="size-4" />
          ) : (
            <ChevronDown aria-hidden className="size-4" />
          )}
        </button>
      </div>
      {error && (
        <p id={errorId} role="alert" className="text-sm text-warn">
          {error}
        </p>
      )}
    </fieldset>
  );
}
