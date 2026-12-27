import { Suspense } from "react";
import { redirect } from "next/navigation";
import { io } from "next/cache";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { FlowScreen } from "@/components/flow-screen";
import { RetryButton } from "@/components/retry-button";
import { resolveExcludedIds } from "@/lib/excluded-groups";
import { frequentShopping } from "@/lib/shopping-frequent";
import { readShoppingList } from "@/lib/shopping-list";
import { shoppingSearchPath, toShoppingOrigin } from "@/lib/shopping-path";
import { fetchAllRows } from "@/lib/supabase/fetch-all-rows";
import { createClient } from "@/lib/supabase/server";
import { FREQUENT_INGREDIENTS } from "../../add/manual/frequent-ingredients";
import { SearchForm } from "./search-form";

/** 자주 사는 재료를 고를 때 보는 최근 등록 수 */
const RECENT_REGISTRATIONS = 300;
const FREQUENT_COUNT = 12;

// 재료 검색해서 담기 (시안 v7 02-5-1). 장보기 화면의 검색 칸에서 온다. 여러 재료를 골라 한 번에 담는다
export default function ShoppingSearchPage({ searchParams }: PageProps<"/shopping/search">) {
  return (
    <FlowScreen title="장보기 목록에 담기" fallback="/shopping" className="pb-0">
      <Suspense fallback={<p className="px-4 pt-3 text-ink-sub">불러오는 중</p>}>
        <SearchIngredients searchParams={searchParams} />
      </Suspense>
    </FlowScreen>
  );
}

function LoadFailed() {
  return (
    <div className="flex items-center justify-between gap-3 px-4 pt-3">
      <p role="alert">불러오지 못함</p>
      <RetryButton />
    </div>
  );
}

async function SearchIngredients({ searchParams }: Pick<PageProps<"/shopping/search">, "searchParams">) {
  await io();
  const from = toShoppingOrigin((await searchParams).from);
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (isAuthRetryableFetchError(error)) {
    console.error("장보기 담기: 인증 서버 일시 장애", error.status);
    return <LoadFailed />;
  }
  if (!user) redirect(`/login?${new URLSearchParams({ next: shoppingSearchPath(from) })}`);

  const [ingredients, aliases, registered, prefs, groups, items] = await Promise.all([
    fetchAllRows((start, end) =>
      supabase
        .from("ingredients")
        .select("id, name, is_basic_seasoning, is_always_available", { count: "exact" })
        .order("name")
        .order("id")
        .range(start, end),
    ),
    fetchAllRows((start, end) =>
      supabase.from("ingredient_aliases").select("ingredient_id, alias", { count: "exact" }).order("id").range(start, end),
    ),
    // 다 먹거나 버린 재료도 센다. 사용자별 행은 RLS에 더해 user_id로 한 번 더 제한한다
    supabase
      .from("inventory")
      .select("ingredient_id")
      .eq("user_id", user.id)
      .order("id", { ascending: false })
      .limit(RECENT_REGISTRATIONS),
    supabase.from("user_ingredient_prefs").select("ingredient_id").eq("user_id", user.id).eq("kind", "excluded"),
    supabase.from("user_excluded_groups").select("group_key, off_ingredient_ids").eq("user_id", user.id),
    readShoppingList(supabase, user.id),
  ]);
  if (ingredients.error || aliases.error || registered.error || prefs.error || groups.error || !items) {
    console.error(
      "장보기 담기: 읽기 실패",
      ingredients.error ?? aliases.error ?? registered.error ?? prefs.error ?? groups.error,
    );
    return <LoadFailed />;
  }

  return (
    <SearchForm
      ingredients={ingredients.data.filter((item) => !item.is_always_available).map(({ id, name }) => ({ id, name }))}
      aliases={aliases.data}
      listedIds={items.map(({ ingredientId }) => ingredientId)}
      frequent={frequentShopping({
        registeredIds: registered.data.map(({ ingredient_id }) => ingredient_id),
        ingredients: ingredients.data,
        excludedIds: resolveExcludedIds(prefs.data.map(({ ingredient_id }) => ingredient_id), groups.data, ingredients.data),
        defaults: FREQUENT_INGREDIENTS,
        count: FREQUENT_COUNT,
      })}
      from={from}
    />
  );
}
