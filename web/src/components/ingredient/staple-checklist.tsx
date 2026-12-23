import { Check } from "lucide-react";

// 집에 있는 기본 양념 체크 목록. 온보딩(AUTH-3)과 재료 설정(MY-3)이 같이 쓴다.
// 제목은 화면마다 크기가 달라서 부르는 쪽이 둔다.
export function StapleChecklist({
  seasonings,
  checked,
  onToggle,
  disabled,
}: {
  /** 사전에서 기본 양념으로 표시한 재료 (물 제외) */
  seasonings: readonly { id: number; name: string }[];
  checked: ReadonlySet<number>;
  onToggle: (id: number, checked: boolean) => void;
  disabled: boolean;
}) {
  return (
    <fieldset disabled={disabled} className="grid min-w-0 grid-cols-2 gap-2">
      <legend className="sr-only">집에 있는 양념</legend>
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
