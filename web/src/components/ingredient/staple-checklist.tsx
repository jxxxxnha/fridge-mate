import { Check } from "lucide-react";

// 재료 설정(MY-3, 시안 10)의 기본 양념 체크 목록. 온보딩(AUTH-3, 시안 13)은 사진 표(staple-photo-grid.tsx)를 쓴다.
// 제목은 부르는 쪽이 둔다. 온보딩은 "집에 있는 양념", 재료 설정은 "보유 양념"이다.

/** 제목 아래 설명 한 줄. 두 화면이 같은 말을 쓴다 */
export const STAPLE_HINT = "선택한 양념은 레시피에서 '보유'로 표시";

export type StaplePickerProps = {
  /** 화면 읽기 프로그램이 읽는 묶음 이름. 화면의 제목과 같은 말을 넘긴다 */
  label: string;
  /** 사전에서 기본 양념으로 표시한 재료 (물 제외) */
  seasonings: readonly { id: number; name: string }[];
  checked: ReadonlySet<number>;
  onToggle: (id: number, checked: boolean) => void;
  disabled: boolean;
};

export function StapleChecklist({
  label,
  seasonings,
  checked,
  onToggle,
  disabled,
}: StaplePickerProps) {
  return (
    <fieldset disabled={disabled} className="grid min-w-0 grid-cols-2 gap-2">
      <legend className="sr-only">{label}</legend>
      {seasonings.map((item) => (
        <label
          key={item.id}
          className="group flex min-h-12 items-center gap-3 rounded-lg border border-border px-4 text-base active:bg-muted has-checked:border-primary has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-disabled:opacity-50"
        >
          <input
            type="checkbox"
            className="sr-only"
            checked={checked.has(item.id)}
            onChange={(e) => onToggle(item.id, e.target.checked)}
          />
          {/* 색만으로 체크를 알리지 않게 체크 표시를 같이 그린다 (DESIGN.md 5장) */}
          <span
            aria-hidden
            className="flex size-5 shrink-0 items-center justify-center rounded-sm border border-input group-has-checked:border-primary group-has-checked:bg-primary group-has-checked:text-primary-foreground"
          >
            <Check className="invisible size-4 group-has-checked:visible" />
          </span>
          {item.name}
        </label>
      ))}
    </fieldset>
  );
}
