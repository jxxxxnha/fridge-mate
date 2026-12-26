import Image from "next/image";
import { Suspense } from "react";
import { io } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { getRecipeDetail, RecipeDetailUnauthorizedError, type DetailIngredient } from "@/lib/recipe-detail-data";
import { CookingConfirmation } from "./cooking-confirmation";
import { RecipeSource } from "./recipe-source";

// 사용자별 냉장고 상태를 요청할 때마다 다시 읽는다.
export const instant = false;

function IngredientList({ items }: { items: DetailIngredient[] }) {
  return (
    <ul className="min-w-0 divide-y divide-border">
      {items.map((item) => (
        <li key={item.id} className="break-words py-3 text-base">
          <div className="font-medium">
            {item.rawText}{item.optional && <span className="ml-1 font-normal text-muted-foreground">(선택)</span>}
          </div>
          {item.state === "staple" ? <p className="text-muted-foreground">보유</p> :
            item.state === "water" ? item.needed && <p className="text-muted-foreground">필요 {item.needed}</p> :
            item.state === "unknown" ? null :
            item.state === "present" ? <p className="text-muted-foreground">보유</p> :
            item.state === "missing" ? item.needed && <p className="text-muted-foreground">필요 {item.needed}</p> :
            <p className="text-muted-foreground">필요 {item.needed} · 보유 {item.held}{item.state === "short" && " (부족)"}</p>}
        </li>
      ))}
    </ul>
  );
}

export default function RecipeDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<div className="px-5 py-6 text-base">레시피 불러오는 중</div>}>
    <RecipeDetailContent params={params} />
  </Suspense>;
}

async function RecipeDetailContent({ params }: { params: Promise<{ id: string }> }) {
  await io();
  const { id } = await params;
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) notFound();
  let detail;
  try {
    detail = await getRecipeDetail(Number(id));
  } catch (error) {
    if (error instanceof RecipeDetailUnauthorizedError) {
      redirect(`/login?next=${encodeURIComponent(`/recipes/${id}`)}`);
    }
    throw error;
  }
  if (!detail) notFound();

  return (
    <article className="mx-auto w-full max-w-2xl pb-28">
      {detail.imageUrl && <div className="relative aspect-video w-full"><Image src={detail.imageUrl} alt="" fill unoptimized sizes="(max-width: 672px) 100vw, 672px" className="object-cover" /></div>}
      <div className="space-y-8 px-5 py-6">
        <header>
          <h1 className="break-words text-2xl font-bold">{detail.title}</h1>
          {detail.servings != null && <p className="mt-1 text-muted-foreground">{detail.servings}인분</p>}
        </header>
        {detail.sns && <RecipeSource sns={detail.sns} />}
        <section>
          <h2 className="text-lg font-semibold">보유 재료</h2>
          <IngredientList items={detail.have} />
        </section>
        <section>
          <h2 className="text-lg font-semibold">부족한 재료</h2>
          <IngredientList items={detail.missing} />
        </section>
        {detail.unknown.length > 0 && <section>
          <h2 className="text-lg font-semibold">확인 불가</h2>
          <IngredientList items={detail.unknown} />
        </section>}
        <section>
          <h2 className="text-lg font-semibold">조리 순서</h2>
          <ol className="mt-3 list-decimal space-y-3 break-words pl-6 text-base">
            {detail.steps.map((step, index) => <li key={index} className="pl-1">{step}</li>)}
          </ol>
        </section>
      </div>
      <div className="fixed inset-x-0 bottom-0 border-t border-border bg-background px-5 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-4">
        <CookingConfirmation recipeId={Number(id)} ingredients={detail.cookingIngredients} />
      </div>
    </article>
  );
}
