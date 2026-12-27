import Image from "next/image";
import { ChevronRight } from "lucide-react";
import { getIngredientPhoto } from "@/components/ingredient/ingredient-photos";
import type { RecipeEntry } from "@/lib/event-log";
import type { DisplayRecipe, MissingKind } from "@/lib/recipe-recommendation-data";
import { RecipeLink } from "./recipe-link";
import { RecipeThumbnail } from "./recipe-thumbnail";

const MAX_MISSING_NAMES = 3;

const MISSING_LABELS: readonly { kind: MissingKind; label: string }[] = [
  { kind: "core", label: "필수 재료" },
  { kind: "support", label: "보조 재료" },
  { kind: "seasoning", label: "양념" },
];

const CARD_CLASS = "block overflow-hidden rounded-sm border border-line bg-background";

// 추천 목록의 카드 한 장 (시안 03). 누르면 레시피 상세(RECIPE-4)로 간다. 모든 카드의 모양이 같다.
// 추천 이유는 서버 문장(reason)을 그대로 쓰지 않고 나눠 보여 준다 (디자인 결정).
// 문장에 부족한 재료 이름이 들어 있어 아래 부족 줄과 겹치고, 기본 양념을 세지 않아 개수가 목록과 달라 보였다.
// - 임박: 사진 위 꼬리표에 개수, 오른쪽 아래 동그라미에 그 재료들의 그림. 0개면 둘 다 뺀다.
//   사진 위에 얹는 색이라 다크 모드에서도 바뀌지 않는 값을 쓴다 (냉장고 안 장면의 꼬리표와 같다)
// - SNS 출처: 사진 오른쪽 위 꼬리표. 인기 표시가 켜진 레시피는 옆에 `인기`를 하나 더 둔다. 식약처 레시피에는 없다
// - 부족: 필수 재료, 보조 재료, 양념을 줄로 나눈다. 부족한 것이 없는 줄은 뺀다.
//   목록은 재료가 있는지만 보고 상세는 양과 선택 재료까지 보여 줘서(설계 문서 6-2 표),
//   "부족한 재료 없음"이라고 적으면 상세의 부족한 재료와 어긋날 수 있다
// - 제외 재료: 검색 결과에만 있다. 추천과 달리 못 먹는 재료가 든 레시피도 나오므로 빼놓지 않고 모두 쓴다
// 이름과 부족한 재료는 말줄임하지 않고 줄을 넘긴다. 카드가 그만큼 아래로 길어진다
export function RecipeCard({ recipe, entry }: { recipe: DisplayRecipe; entry: RecipeEntry }) {
  const expiringCount = recipe.uses_expiring_ids.length;

  return (
    <RecipeLink
      recipeId={recipe.recipe_id}
      entry={entry}
      className={`${CARD_CLASS} outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-ink/5`}
    >
      <div className="relative">
        <RecipeThumbnail src={recipe.image_url} />
        {expiringCount > 0 && (
          <>
            <p className="absolute top-2.5 left-2.5 rounded-sm bg-door-warn px-2 py-1 text-xs font-bold text-white tabular-nums">
              임박 재료 {expiringCount}개 활용
            </p>
            <ExpiringIngredients items={recipe.expiring_ingredients} />
          </>
        )}
        {recipe.sns && <SnsTags sns={recipe.sns} />}
      </div>
      <div className="flex items-center justify-between gap-3 px-3 pt-2.5 pb-3">
        <div className="min-w-0">
          <p className="text-[17px] font-extrabold break-words break-keep">{recipe.title}</p>
          {recipe.excluded_ingredients && recipe.excluded_ingredients.length > 0 && (
            <ExcludedIngredients items={recipe.excluded_ingredients} />
          )}
          {MISSING_LABELS.map(({ kind, label }) => {
            const items = recipe.missing_ingredients.filter((item) => item.kind === kind);
            return items.length > 0 && (
              <MissingIngredients
                key={kind}
                // 여러 종류 중 골라 쓰는 재료는 한 칩에 묶여 있어서 칩 수 대신 부족한 수를 쓴다
                label={`${label} ${kind === "core" ? recipe.missing_core_count : items.length}개 부족`}
                items={items}
              />
            );
          })}
        </div>
        <ChevronRight aria-hidden className="size-4.5 shrink-0 text-ink-muted" strokeWidth={1.8} />
      </div>
    </RecipeLink>
  );
}

// 사진 위 색은 임박 꼬리표처럼 다크 모드에서도 바뀌지 않는 값을 쓴다. 급한 것이 아니라서 경고색 대신 검정이다
function SnsTags({ sns }: { sns: NonNullable<DisplayRecipe["sns"]> }) {
  return (
    <ul className="absolute top-2.5 right-2.5 flex gap-1 text-xs font-bold text-white">
      <li className="rounded-sm bg-door-ink px-2 py-1">SNS</li>
      {sns.is_trending && <li className="rounded-sm bg-door-ink px-2 py-1">인기</li>}
    </ul>
  );
}

// 부족한 재료 칩 한 줄. 이름을 3개까지 쓰고, 나머지는 "외 n개"로 줄인다.
// 모서리는 온보딩 시안(14)의 재료 칩과 같은 6px이다. 누르는 칩이 아니고 고른 재료도 아니라서 초록 대신 옅은 회색을 쓴다
function MissingIngredients({ label, items }: { label: string; items: DisplayRecipe["missing_ingredients"] }) {
  const rest = items.length - MAX_MISSING_NAMES;

  return (
    <div className="mt-1.5 flex items-start gap-2 text-xs">
      <span className="shrink-0 leading-5 text-ink-sub tabular-nums">{label}</span>
      <ul className="flex min-w-0 flex-wrap gap-1">
        {items.slice(0, MAX_MISSING_NAMES).map(({ ingredient_id, name }) => (
          <li
            key={ingredient_id ?? `unmatched:${name}`}
            className="rounded-sm border border-line bg-ink/5 px-2 py-0.25 font-medium wrap-anywhere break-keep"
          >
            {name}
          </li>
        ))}
        {rest > 0 && <li className="pl-1 leading-5 text-ink-sub">외 {rest}개</li>}
      </ul>
    </div>
  );
}

// 이 레시피에 든 제외 재료 칩. 모양은 부족한 재료 칩과 같고 색만 경고색이다. 못 먹는 재료라 개수를 줄이지 않는다
function ExcludedIngredients({ items }: { items: { ingredient_id: number; name: string }[] }) {
  return (
    <div className="mt-1.5 flex items-start gap-2 text-xs">
      <span className="shrink-0 leading-5 font-bold text-warn">제외 재료</span>
      <ul className="flex min-w-0 flex-wrap gap-1">
        {items.map(({ ingredient_id, name }) => (
          <li
            key={ingredient_id}
            className="rounded-sm border border-warn/30 bg-warn-tint px-2 py-0.25 font-bold text-warn wrap-anywhere break-keep"
          >
            {name}
          </li>
        ))}
      </ul>
    </div>
  );
}

// 이 요리에 쓰는 임박 재료 그림. 6px씩 겹쳐 놓고, 한 줄에 안 들어가면 위로 줄을 더한다.
// 그림만 보이므로 이름은 읽기 프로그램에만 알린다
function ExpiringIngredients({ items }: { items: DisplayRecipe["expiring_ingredients"] }) {
  return (
    <ul className="absolute inset-x-2.5 bottom-2.5 flex flex-wrap-reverse justify-end pl-1.5">
      {items.map(({ ingredient_id, name }) => {
        const photo = getIngredientPhoto(name);
        return (
          <li key={ingredient_id} className="-ml-1.5 flex size-7.5 items-center justify-center rounded-full bg-white shadow-bubble">
            {photo ? (
              <Image
                src={photo}
                alt={name}
                width={22}
                height={22}
                // 이미 작게 줄여 둔 파일이라 서버에서 다시 줄이지 않는다
                unoptimized
                className="size-5.5 object-contain"
              />
            ) : (
              // 그림이 없는 재료는 이름 첫 글자 (냉장고 안 장면과 같다)
              <>
                <span aria-hidden className="text-[13px] font-extrabold text-scene-initial">
                  {Array.from(name)[0]}
                </span>
                <span className="sr-only">{name}</span>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// 불러오는 동안 카드 자리에 두는 같은 크기의 빈 칸. 다 불러와도 화면이 덜컹이지 않는다.
// "불러오는 중" 알림(role="status")은 쓰는 쪽(추천 목록)에서 한 번만 단다
export function RecipeCardSkeleton() {
  return (
    <div aria-hidden className={CARD_CLASS}>
      <div className="h-28 bg-ink/5 motion-safe:animate-pulse" />
      <div className="flex flex-col gap-2.5 p-3">
        <div className="h-5 w-1/2 rounded-sm bg-ink/5 motion-safe:animate-pulse" />
        <div className="h-5 w-2/3 rounded-sm bg-ink/5 motion-safe:animate-pulse" />
      </div>
    </div>
  );
}
