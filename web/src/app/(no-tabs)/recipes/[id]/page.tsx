import { Suspense } from "react";
import { io } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { RecipeThumbnail } from "@/app/(tabs)/recipes/recipe-thumbnail";
import { BackButton } from "@/components/back-button";
import { FlowScreen } from "@/components/flow-screen";
import { IngredientThumb } from "@/components/ingredient/ingredient-thumb";
import { getRecipeDetail, RecipeDetailUnauthorizedError, type DetailIngredient } from "@/lib/recipe-detail-data";
import { CookingConfirmation } from "./cooking-confirmation";
import { RecipeSource } from "./recipe-source";

// 레시피 상세 (시안 09): 사진, 보유 재료, 부족한 재료, 조리 순서, 아래에 [요리 완료].

// 사용자별 냉장고 상태를 요청할 때마다 다시 읽는다.
export const instant = false;

export default function RecipeDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense
      fallback={
        <FlowScreen fallback="/recipes">
          <p className="px-5 text-ink-sub">레시피 불러오는 중</p>
        </FlowScreen>
      }
    >
      <RecipeDetailContent params={params} />
    </Suspense>
  );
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

  const facts = [
    detail.servings !== null && `${detail.servings}인분`,
    // SNS 레시피의 출처는 아래 RecipeSource가 채널명과 같이 보여 준다
    !detail.sns && detail.source && `레시피 출처 ${detail.source}`,
  ].filter(Boolean);

  return (
    // 바깥 틀(no-tabs layout)이 홈 바 자리를 비워 두므로 배경을 그 자리까지 늘리고, 아래 고정 바가 그만큼 비운다
    <article className="relative -mb-[env(safe-area-inset-bottom)] flex flex-1 flex-col bg-screen text-ink">
      <RecipeThumbnail src={detail.imageUrl} className="h-39" />
      {/* 사진이 밝든 어둡든 보이게 바탕을 깐다 */}
      <BackButton
        fallback="/recipes"
        className="absolute top-3 left-3 bg-background/90 shadow-switch active:bg-background"
      />

      <div className="flex flex-1 flex-col gap-4.5 px-5 pt-3.5 pb-8 break-keep wrap-anywhere">
        <header>
          <h1 className="text-2xl font-extrabold">{detail.title}</h1>
          {facts.length > 0 && <p className="mt-1 text-[13px] text-ink-sub">{facts.join(" · ")}</p>}
        </header>
        {detail.sns && <RecipeSource sns={detail.sns} />}
        <IngredientSection title="보유 재료" items={detail.have} />
        <IngredientSection title="부족한 재료" items={detail.missing} />
        <IngredientSection title="기타 재료" items={detail.unknown} />
        {detail.steps.length > 0 && (
          <section>
            <h2 className="font-extrabold">조리 순서</h2>
            <ol className="mt-2 flex flex-col gap-2.5">
              {detail.steps.map((step, index) => (
                <li key={index} className="flex gap-2.5 text-sm leading-[1.55]">
                  <span className="mt-px flex size-5.5 shrink-0 items-center justify-center rounded-full bg-main-tint text-xs font-bold text-main tabular-nums">
                    {index + 1}
                  </span>
                  <span className="min-w-0">{step}</span>
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>

      <div className="sticky bottom-0 border-t border-line-strong bg-background px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)]">
        <CookingConfirmation
          recipeId={Number(id)}
          ingredients={detail.cookingIngredients}
          hasSeasoning={detail.hasSeasoning}
        />
      </div>
    </article>
  );
}

// 재료가 없는 묶음은 제목도 두지 않는다
function IngredientSection({ title, items }: { title: string; items: readonly DetailIngredient[] }) {
  if (items.length === 0) return null;
  return (
    <section>
      <h2 className="font-extrabold">{title}</h2>
      <ul>
        {items.map((item) => {
          const line = amountLine(item);
          return (
            <li key={item.id} className="flex min-h-14 items-center gap-3 border-b border-line py-2">
              <IngredientThumb name={item.state === "unknown" || item.state === "unlisted" ? null : item.name} />
              <span className="flex min-w-0 flex-1 flex-col gap-px">
                <span className="text-[15px] font-semibold">
                  {/* 레시피에 적힌 원문 (설계 문서 6장). 사진과 보유 판정은 사전 이름과 번호를 쓴다 */}
                  {item.rawText}
                  {item.optional && <span className="ml-1 font-normal text-ink-sub">(선택)</span>}
                </span>
                {line && <span className="text-xs text-ink-sub tabular-nums">{line}</span>}
              </span>
              {item.state === "unknown" ? null : item.state === "short" || item.state === "missing" || item.state === "unlisted" ? (
                <span className="shrink-0 text-xs font-bold text-warn">부족</span>
              ) : (
                <span className="shrink-0 text-xs font-bold text-main">보유</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** 이름 아래 줄. 양을 견줄 수 없는 재료(양념, 단위를 바꿀 수 없는 재료)는 보유 여부만 알리므로 비운다 */
function amountLine({ state, needed, held }: DetailIngredient): string | null {
  if (state === "present" || state === "staple" || state === "unknown" || !needed) return null;
  return held ? `필요 ${needed} · 보유 ${held}` : `필요 ${needed}`;
}
