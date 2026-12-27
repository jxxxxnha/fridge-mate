import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { RetryButton } from "@/components/retry-button";
import { buttonVariants } from "@/components/ui/button";
import { getTodayKST } from "@/lib/expiry";
import { loadRecipeData } from "@/lib/recipe-recommendation-data";
import { shoppingRecipesPath, type ShoppingOrigin } from "@/lib/shopping-path";
import type { ShoppingItem } from "@/lib/shopping-recommendation";
import { fetchAllRows } from "@/lib/supabase/fetch-all-rows";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { Notice, Photo } from "./shopping-screen";

type Props = { userId: string; listedIds: readonly number[]; from: ShoppingOrigin };

// 02-5 아래쪽의 장보기 추천. 하나만 더 사면 추천 요리가 늘어나는 재료를 많이 늘어나는 순서로 5개까지 보여 준다.
// 이미 담은 재료와 늘어나는 요리가 없는 재료는 넣지 않는다. 줄을 누르면 늘어나는 요리(02-6)로 간다
export async function ShoppingRecommendations(props: Props) {
  const result = await recommend(props);
  if (result === "failed") return <Notice message="불러오지 못함" action={<RetryButton />} />;
  if (result === "empty-fridge") {
    return (
      <Notice
        message="등록된 재료 없음"
        action={
          <Link href="/add" className={cn(buttonVariants({ variant: "sub", size: "cta" }), "h-11")}>
            재료 등록
          </Link>
        }
      />
    );
  }
  if (result.length === 0) return <Notice message="지금 재료로 늘어나는 요리 없음" />;
  return (
    <>
      <p className="mt-2 font-bold break-keep">이것만 사면 더 다양한 요리 가능</p>
      <p className="mt-0.5 text-[13px] text-ink-sub">현재 보유 재료를 기준으로 추천</p>
      <ul className="mt-1 divide-y divide-line">
        {result.map(({ ingredient_id, name, added_recipes }) => (
          <li key={ingredient_id}>
            <Link
              href={shoppingRecipesPath(ingredient_id, props.from)}
              className="flex min-h-16 items-center gap-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-muted"
            >
              <Photo name={name} size={44} />
              <span className="min-w-0 flex-1">
                <span className="block font-bold break-words break-keep">{name}</span>
                <span className="block text-[13px] text-ink-sub tabular-nums">
                  추천 요리 <span className="font-extrabold text-main">{added_recipes}개</span> 늘어남
                </span>
              </span>
              <span className="flex shrink-0 items-center text-[13px] font-bold text-main">
                확인
                <ChevronRight aria-hidden className="size-4" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

async function recommend({ userId, listedIds }: Props): Promise<ShoppingItem[] | "failed" | "empty-fridge"> {
  try {
    const supabase = await createClient();
    const inventory = await fetchAllRows((from, to) =>
      supabase
        .from("inventory")
        .select(
          "ingredient_id, quantity, unit, expires_at, ingredients (name, owner_id, category, is_basic_seasoning, is_always_available)",
          { count: "exact" },
        )
        .eq("user_id", userId)
        .eq("status", "active")
        .order("id")
        .range(from, to),
    );
    if (inventory.error) throw new Error("재고 읽기 실패", { cause: inventory.error });
    if (inventory.data.length === 0) return "empty-fridge";

    // 모델에 넣을 재료가 없으면 레시피와 사전을 읽지 않는다. 모델 파일도 추천할 때만 읽는다
    const today = getTodayKST();
    const { hasShoppingInput, recommendShopping } = await import("@/lib/shopping-recommendation");
    if (!hasShoppingInput(inventory.data, today)) return [];
    const { input, ingredients } = await loadRecipeData({ forSearch: false, inventory: inventory.data });
    return recommendShopping(input, ingredients, today, listedIds)
      .filter(({ added_recipes }) => added_recipes > 0)
      .sort((a, b) => b.added_recipes - a.added_recipes || a.name.localeCompare(b.name, "ko"));
  } catch (error) {
    console.error("장보기 추천: 불러오기 실패", error);
    return "failed";
  }
}

/** 추천을 계산하는 동안의 회색 줄 5개 */
export function RecommendationsLoading() {
  return (
    <div role="status" className="mt-3 divide-y divide-line">
      <span className="sr-only">불러오는 중</span>
      {Array.from({ length: 5 }, (_, index) => (
        <div key={index} aria-hidden className="flex h-16 items-center gap-3">
          <span className="size-11 rounded-sm bg-muted" />
          <span className="h-4 w-32 rounded-sm bg-muted" />
        </div>
      ))}
    </div>
  );
}
