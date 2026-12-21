import type { RecipeEntry } from "@/lib/event-log";
import type { DisplayRecipe } from "@/lib/recipe-recommendation-data";
import { RecipeLink } from "./recipe-link";
import { RecipeThumbnail } from "./recipe-thumbnail";

const MAX_MISSING_NAMES = 3;

// 부족한 재료는 이름을 3개까지 쓰고, 나머지는 "외 n개"로 줄인다.
function formatMissing(items: DisplayRecipe["missing_ingredients"]): string {
  const names = items.slice(0, MAX_MISSING_NAMES).map((item) => item.name).join(", ");
  const rest = items.length - MAX_MISSING_NAMES;
  return rest > 0 ? `${names} 외 ${rest}개` : names;
}

// 추천 목록의 카드 한 장. 누르면 레시피 상세(RECIPE-4)로 간다.
// 추천 이유는 서버 문장(reason)을 그대로 쓰지 않고 두 줄로 나눠 보여 준다 (디자인 결정).
// 문장에 부족한 재료 이름이 들어 있어 아래 부족 줄과 겹치고, 기본 양념을 세지 않아 개수가 목록과 달라 보였다.
// - 임박: 추천 순서를 가장 크게 가르는 값이라 굵게 둔다. 0개면 줄을 뺀다
// - 부족: 기본 양념까지 포함한 목록. 없으면 줄을 뺀다.
//   목록은 재료가 있는지만 보고 상세는 양과 선택 재료까지 보여 줘서(설계 문서 6-2 표),
//   "부족 재료 없음"이라고 적으면 상세의 부족한 재료와 어긋날 수 있다
export function RecipeCard({ recipe, entry }: { recipe: DisplayRecipe; entry: RecipeEntry }) {
  const expiringCount = recipe.uses_expiring_ids.length;

  return (
    <RecipeLink
      recipeId={recipe.recipe_id}
      entry={entry}
      className="flex gap-3 rounded-lg border border-border p-3 active:bg-muted"
    >
      <RecipeThumbnail src={recipe.image_url} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="line-clamp-2 break-words break-keep font-medium">{recipe.title}</p>
        {expiringCount > 0 && <p className="text-sm font-bold tabular-nums">임박 {expiringCount}개 사용</p>}
        {recipe.missing_ingredients.length > 0 && (
          <p className="break-words break-keep text-sm">
            <span className="text-muted-foreground">부족</span> {formatMissing(recipe.missing_ingredients)}
          </p>
        )}
      </div>
    </RecipeLink>
  );
}

// 불러오는 동안 카드 자리에 두는 같은 크기의 빈 칸. 다 불러와도 화면이 덜컹이지 않는다.
// 추천 목록과 홈의 추천 칸이 같이 쓴다. "불러오는 중" 알림(role="status")은 쓰는 쪽에서 한 번만 단다
export function RecipeCardSkeleton() {
  return (
    <div aria-hidden className="flex gap-3 rounded-lg border border-border p-3">
      <div className="size-20 shrink-0 rounded-md bg-muted motion-safe:animate-pulse" />
      <div className="flex flex-1 flex-col gap-2 py-1">
        <div className="h-5 w-2/3 rounded-sm bg-muted motion-safe:animate-pulse" />
        <div className="h-4 w-full rounded-sm bg-muted motion-safe:animate-pulse" />
        <div className="h-4 w-1/3 rounded-sm bg-muted motion-safe:animate-pulse" />
      </div>
    </div>
  );
}
