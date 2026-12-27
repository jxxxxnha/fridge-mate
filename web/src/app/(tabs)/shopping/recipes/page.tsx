import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { io } from "next/cache";
import { ChevronRight } from "lucide-react";
import { getIngredientPhoto } from "@/components/ingredient/ingredient-photos";
import { RetryButton } from "@/components/retry-button";
import { buttonVariants } from "@/components/ui/button";
import { getExpiryStatus, getTodayKST } from "@/lib/expiry";
import { withJosa } from "@/lib/josa";
import { loadRecipeData, RecommendationUnauthorizedError } from "@/lib/recipe-recommendation-data";
import { readShoppingList } from "@/lib/shopping-list";
import { shoppingPath, shoppingRecipesPath, toShoppingOrigin } from "@/lib/shopping-path";
import { cn } from "@/lib/utils";
import { Notice, Photo, ShoppingScreen } from "../shopping-screen";
import { AddButton } from "./add-button";

// ○○을 사면 늘어나는 요리 (시안 v7 02-6). 장보기 추천의 한 줄을 누르면 온다.
// 지금은 추천에 없지만 이 재료 하나를 사면 새로 들어오는 레시피를 추천 순서대로 보여 준다
export default function ShoppingRecipesPage({ searchParams }: PageProps<"/shopping/recipes">) {
  return (
    <ShoppingScreen>
      <Suspense fallback={<p className="px-4 pt-3 text-ink-sub">불러오는 중</p>}>
        <AddedRecipes searchParams={searchParams} />
      </Suspense>
    </ShoppingScreen>
  );
}

async function AddedRecipes({ searchParams }: Pick<PageProps<"/shopping/recipes">, "searchParams">) {
  await io();
  const query = await searchParams;
  const from = toShoppingOrigin(query.from);
  const ingredientId = Number(query.id);
  const result = await load(ingredientId);
  if (result === "login") redirect(`/login?${new URLSearchParams({ next: shoppingRecipesPath(ingredientId, from) })}`);
  if (result === "failed") return <Notice className="px-4" message="불러오지 못함" action={<RetryButton />} />;
  if (result === "not-found") {
    return (
      <Notice
        className="px-4"
        message="찾을 수 없음"
        action={
          <Link href={shoppingPath(from)} className={cn(buttonVariants({ variant: "sub", size: "cta" }), "h-11")}>
            장보기
          </Link>
        }
      />
    );
  }

  const { name, listed, recipes } = result;
  return (
    <>
      {/* 아래 여백은 바닥에 붙은 [장보기 목록에 ○○ 추가](add-button.tsx)에 마지막 줄이 가리지 않을 만큼이다 */}
      <div className="px-4 pt-1 pb-28">
        <div className="flex items-center gap-3.5 rounded-sm border border-line bg-background p-4">
          <Photo name={name} size={56} />
          <div className="min-w-0">
            <h2 className="text-[19px] font-extrabold break-words break-keep">{withJosa(name, "을/를")} 사면</h2>
            <p className="mt-0.5 text-sm tabular-nums">
              {recipes.length > 0 ? (
                <>
                  추천 요리 <span className="font-extrabold text-main">{recipes.length}개</span> 늘어남
                </>
              ) : (
                "늘어나는 요리 없음"
              )}
            </p>
          </div>
        </div>
        {recipes.length > 0 && (
          <>
            <h3 className="mt-5 text-xs font-bold break-keep text-ink-muted">
              냉장고 재료 + {withJosa(name, "으로/로")} 만드는 요리
            </h3>
            <ul className="divide-y divide-line">
              {recipes.map((recipe) => (
                <li key={recipe.id}>
                  <Link
                    href={`/recipes/${recipe.id}`}
                    className="flex min-h-16 items-center gap-3 py-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-muted"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block font-bold break-words break-keep">{recipe.title}</span>
                      <Chips owned={recipe.owned} added={name} />
                    </span>
                    <span className="flex shrink-0 items-center text-[13px] font-bold text-main">
                      레시피 확인
                      <ChevronRight aria-hidden className="size-4" />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <AddButton ingredientId={ingredientId} name={name} from={from} listed={listed} />
    </>
  );
}

// 가지고 있는 재료 그림을 겹쳐 놓고, + 뒤에 살 재료 그림을 놓는다. 사진이 없는 재료는 그림에서만 빠진다
function Chips({ owned, added }: { owned: readonly string[]; added: string }) {
  const photos = owned.flatMap((name) => getIngredientPhoto(name) ?? []);
  const addedPhoto = getIngredientPhoto(added);
  return (
    <span className="mt-2 flex flex-wrap items-center gap-y-1.5 pl-0.5">
      <span className="sr-only">{[...owned, added].join(", ")}</span>
      {photos.map((photo, index) => (
        <Chip key={photo} photo={photo} className={index > 0 ? "-ml-1.5" : undefined} />
      ))}
      {addedPhoto && (
        <>
          {photos.length > 0 && (
            <span aria-hidden className="mx-2 text-[15px] font-extrabold text-ink-muted">
              +
            </span>
          )}
          <Chip photo={addedPhoto} />
        </>
      )}
    </span>
  );
}

function Chip({ photo, className }: { photo: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-7.5 items-center justify-center rounded-full bg-white shadow-[0_0_0_2px_rgb(255_255_255/90%),0_2px_5px_rgb(0_0_0/20%)]",
        className,
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- 이미 작게 줄여 둔 파일이다 */}
      <img src={photo} alt="" width={22} height={22} className="size-5.5 object-contain" />
    </span>
  );
}

type AddedRecipesResult = {
  name: string;
  /** 이미 장보기 목록에 담은 재료인지 */
  listed: boolean;
  recipes: { id: number; title: string; /** 냉장고에 있는 재료 이름 */ owned: string[] }[];
};

async function load(ingredientId: number): Promise<AddedRecipesResult | "login" | "failed" | "not-found"> {
  try {
    const { supabase, userId, input, recipes, ingredients, recipeIngredientsById } = await loadRecipeData({ forSearch: false });
    const ingredient = ingredients.find(({ id, owner_id }) => id === ingredientId && owner_id === null);
    if (!ingredient || input.excluded_ids.includes(ingredientId)) return "not-found";

    const today = getTodayKST();
    const { addedRecipeIds } = await import("@/lib/shopping-recommendation");
    const titles = new Map(recipes.map(({ id, title }) => [id, title]));
    const hidden = new Set([input.water_ingredient_id, ...input.basic_seasoning_ids, ...(input.recipe_seasoning_ids ?? []), ingredientId]);
    const owned = new Set(
      input.inventory
        .filter(({ ingredient_id, expires_at }) => !hidden.has(ingredient_id) && getExpiryStatus(expires_at, today) !== "expired")
        .map(({ ingredient_id }) => ingredient_id),
    );
    const items = await readShoppingList(supabase, userId);
    return {
      name: ingredient.name,
      listed: items?.some((item) => item.ingredientId === ingredientId) ?? false,
      recipes: addedRecipeIds(input, ingredientId, today).map((id) => ({
        id,
        title: titles.get(id) ?? "",
        owned: [
          ...new Set(
            (recipeIngredientsById.get(id) ?? []).flatMap(({ ingredient_id }) =>
              ingredient_id !== null && owned.has(ingredient_id) ? [input.ingredient_names[ingredient_id]] : [],
            ),
          ),
        ],
      })),
    };
  } catch (error) {
    if (error instanceof RecommendationUnauthorizedError) return "login";
    console.error("장보기: 늘어나는 요리 불러오기 실패", error);
    return "failed";
  }
}
