import { useId, type ReactNode } from "react";
import { cn } from "cn";
import { RecipeLink } from "@/app/(tabs)/recipes/recipe-link";
import { RecipeThumbnail } from "@/app/(tabs)/recipes/recipe-thumbnail";
import { buttonVariants } from "@/components/ui/button";
import type { DiscoverRecipe } from "@/lib/recipe-recommendation-data";

// 한 장이 카드 자리를 꽉 채우고, 밀면 한 장씩 멈춘다.
// 화면이 아주 짧으면(가로로 눕힌 휴대폰, 글자를 크게 키운 화면) 재료와 버튼이 잘리지 않게 카드가 길어진다
const CARD_CLASS =
  "flex h-full snap-start snap-always flex-col [@media(max-height:600px)]:h-auto [@media(max-height:600px)]:min-h-full";
const PHOTO_CLASS = "h-auto min-h-40 basis-1/2 [@media(max-height:600px)]:h-40 [@media(max-height:600px)]:flex-none";

// 넘겨 보기의 카드 한 장: 사진, 이름, 양념을 뺀 재료, [레시피 보기].
// 사진은 위쪽 절반에만 둔다. 식약처 사진은 320×320이 많아서 화면 가득 키우면 흐리고 음식의 양옆이 잘린다.
// 재료는 줄이지 않고 모두 쓴다. 온보딩을 하지 않은 사람은 못 먹는 재료를 여기서 보고 알아야 한다.
// 재료가 많거나 이름이 길면 사진이 그만큼 줄어든다
export function DiscoverCard({
  recipe,
  isCurrent,
  preload,
  onOpen,
}: {
  recipe: DiscoverRecipe;
  /** 지금 보고 있는 카드인지. 나머지 카드는 키보드와 화면 읽기 프로그램이 건너뛴다 */
  isCurrent: boolean;
  /** 곧 볼 카드라 사진을 미리 받을지 */
  preload: boolean;
  /** 레시피 상세로 갈 때 */
  onOpen: () => void;
}) {
  const titleId = useId();
  return (
    <article aria-labelledby={titleId} inert={!isCurrent} className={CARD_CLASS}>
      <RecipeThumbnail src={recipe.image_url} loading={preload ? "eager" : "lazy"} className={PHOTO_CLASS} />
      <div className="flex shrink-0 grow flex-col px-5 pt-3.5 pb-4">
        <h2 id={titleId} className="text-2xl font-extrabold wrap-anywhere break-keep">
          {recipe.title}
        </h2>
        <ul aria-label="재료" className="mt-2.5 mb-4 flex flex-wrap gap-1 text-[13px]">
          {recipe.ingredients.map((name) => (
            <li
              key={name}
              className="rounded-sm border border-line bg-ink/5 px-2 py-0.25 font-medium wrap-anywhere break-keep"
            >
              {name}
            </li>
          ))}
        </ul>
        <RecipeLink
          recipeId={recipe.recipe_id}
          entry="discover"
          onNavigate={onOpen}
          className={cn(buttonVariants({ variant: "main", size: "cta" }), "mt-auto w-full")}
        >
          레시피 보기
        </RecipeLink>
      </div>
    </article>
  );
}

/** 다음 레시피를 받는 동안 카드 자리에 두는 같은 크기의 빈 칸 */
export function DiscoverCardSkeleton({ isCurrent = true }: { isCurrent?: boolean }) {
  return (
    <div role="status" inert={!isCurrent} className={CARD_CLASS}>
      <span className="sr-only">불러오는 중</span>
      <div aria-hidden className={cn("bg-ink/5 motion-safe:animate-pulse", PHOTO_CLASS)} />
      <div aria-hidden className="flex flex-col gap-3 px-5 pt-4">
        <div className="h-7 w-2/3 rounded-sm bg-ink/5 motion-safe:animate-pulse" />
        <div className="h-5 w-full rounded-sm bg-ink/5 motion-safe:animate-pulse" />
      </div>
    </div>
  );
}

/** 카드 자리에 두는 짧은 안내와 버튼 */
export function DiscoverNotice({
  text,
  isCurrent = true,
  children,
}: {
  text: string;
  isCurrent?: boolean;
  children?: ReactNode;
}) {
  return (
    <div inert={!isCurrent} className={cn(CARD_CLASS, "items-center justify-center gap-4 px-5")}>
      <p role="status" className="text-ink-sub">
        {text}
      </p>
      {children}
    </div>
  );
}
