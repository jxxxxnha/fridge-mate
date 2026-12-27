import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

// 이름만 있는 체크 목록 (시안 10). 재료 설정(MY-3)의 기본 양념과, 못 먹는 재료 묶음에 든 재료(excluded-picker.tsx)가 쓴다.
// 온보딩의 양념(AUTH-3, 시안 13)은 사진 표(ingredient-photo-grid.tsx)를 쓴다.

/** 양념 제목 아래 설명 한 줄. 온보딩과 재료 설정이 같은 말을 쓴다 */
export const STAPLE_HINT = "선택한 양념은 레시피에서 '보유'로 표시";

export function IngredientChecklist<Id extends number | string>({
  label,
  items,
  checked,
  onToggle,
  disabled,
  columns = 2,
}: {
  /** 화면 읽기 프로그램이 읽는 묶음 이름. 화면의 제목과 같은 말을 넘긴다 */
  label: string;
  items: readonly { id: Id; name: string }[];
  checked: ReadonlySet<Id>;
  onToggle: (id: Id, checked: boolean) => void;
  disabled: boolean;
  columns?: 1 | 2;
}) {
  return (
    <fieldset disabled={disabled} className={cn("grid min-w-0 gap-2", columns === 2 && "grid-cols-2")}>
      <legend className="sr-only">{label}</legend>
      {items.map((item) => (
        <label
          key={item.id}
          // 고른 칸의 테두리는 1.5px이다. 바깥으로 0.5px을 더해서 고를 때 칸 안이 밀리지 않는다
          className="group flex min-h-11 items-center gap-2.5 rounded-sm border border-line-strong bg-background px-3 text-sm font-medium outline-main active:bg-muted has-checked:border-main has-checked:bg-main-tint has-checked:font-semibold has-checked:ring-[0.5px] has-checked:ring-main has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-disabled:opacity-50"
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
            className="flex size-4.5 shrink-0 items-center justify-center rounded-[3px] border border-line-strong group-has-checked:border-main group-has-checked:bg-main group-has-checked:text-main-foreground"
          >
            <Check strokeWidth={3} className="invisible size-3 group-has-checked:visible" />
          </span>
          {item.name}
        </label>
      ))}
    </fieldset>
  );
}
