import Image from "next/image";
import { Check, ChevronDown } from "lucide-react";
import { getIngredientPhoto } from "./ingredient-photos";

// 재료를 사진 보고 고르는 표. 온보딩의 식재료와 기본 양념(시안 13), 못 먹는 재료 묶음(시안 14)이 같이 쓴다. 한 줄에 세 칸이다.
// 시안 13의 선 그림 대신 냉장고 목록과 같은 재료 사진을 쓴다 (docs/design/README.md).
export function IngredientPhotoGrid<Id extends number | string>({
  label,
  items,
  checked,
  onToggle,
  disabled,
}: {
  /** 화면 읽기 프로그램이 읽는 묶음 이름. 화면의 제목과 같은 말을 넘긴다 */
  label: string;
  items: readonly {
    id: Id;
    name: string;
    /** 사진을 빌려 올 재료의 표준 이름. 없으면 name의 사진을 쓴다 */
    photoName?: string;
    /** 누르면 바로 골라지지 않고 더 고르는 창이 열리는 칸 */
    opensSheet?: boolean;
  }[];
  checked: ReadonlySet<Id>;
  onToggle: (id: Id, checked: boolean) => void;
  disabled: boolean;
}) {
  return (
    <fieldset disabled={disabled} className="grid min-w-0 grid-cols-3 gap-2">
      <legend className="sr-only">{label}</legend>
      {items.map((item) => {
        const photo = getIngredientPhoto(item.photoName ?? item.name);
        return (
          <label
            key={item.id}
            // 고른 칸의 테두리는 2px이다. 안쪽 그림자(ring)로 1px을 더해서 고를 때 칸 안이 밀리지 않는다
            className="group relative flex min-h-26 flex-col items-center justify-center gap-2 rounded-sm border border-line-strong bg-background px-1 py-3 text-center text-sm text-ink outline-main active:bg-muted has-checked:border-main has-checked:bg-main-tint has-checked:font-bold has-checked:inset-ring has-checked:inset-ring-main has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-disabled:opacity-50"
          >
            <input
              type="checkbox"
              className="sr-only"
              checked={checked.has(item.id)}
              onChange={(e) => onToggle(item.id, e.target.checked)}
            />
            {/* 사진이 없는 재료도 자리를 비워 둬서 이름이 같은 높이에 온다. 이름이 아래 있어 읽기 프로그램에는 알리지 않는다 */}
            <span className="size-12">
              {photo && (
                <Image
                  src={photo}
                  alt=""
                  width={48}
                  height={48}
                  // 이미 작게 줄여 둔 파일이라 서버에서 다시 줄이지 않는다
                  unoptimized
                  className="size-12 object-contain drop-shadow-photo"
                />
              )}
            </span>
            {item.opensSheet ? (
              <span className="flex items-center gap-0.5">
                {item.name}
                <span className="sr-only"> 종류 선택</span>
                <ChevronDown aria-hidden className="-mr-1 size-4 text-ink-sub" />
              </span>
            ) : (
              item.name
            )}
            {/* 색만으로 고른 것을 알리지 않게 체크 표시를 같이 그린다 (DESIGN.md 5장). 고를 때만 커지며 나타나고, 뺄 때는 바로 사라진다 (시안) */}
            <span
              aria-hidden
              className="absolute top-1.5 right-1.5 flex size-5 scale-40 items-center justify-center rounded-full bg-main text-main-foreground opacity-0 group-has-checked:scale-100 group-has-checked:opacity-100 motion-safe:group-has-checked:transition-[scale,opacity] motion-safe:group-has-checked:duration-200 motion-safe:group-has-checked:ease-[cubic-bezier(.3,1.6,.5,1)]"
            >
              <Check className="size-3" strokeWidth={3.2} />
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}
