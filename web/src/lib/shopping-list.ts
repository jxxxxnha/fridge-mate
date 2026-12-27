import "server-only";

import { resolveExcludedIds, type ExcludedGroupRow } from "@/lib/excluded-groups";
import { fetchAllRows } from "@/lib/supabase/fetch-all-rows";
import type { createClient } from "@/lib/supabase/server";

// 사용자가 담은 장보기 목록 (shopping_list). 홈 포스트잇, 장보기 화면, 요리 목록의 버튼이 같이 읽는다.
// 담기와 빼기는 shopping-list-actions.ts에 있다. 재료를 등록하면 DB 트리거가 목록에서 뺀다.

type Client = Awaited<ReturnType<typeof createClient>>;

export type ShoppingListItem = { ingredientId: number; name: string; addedAt: string };

/** 담은 순서대로 읽는다. 읽지 못하면 null이다 */
export async function readShoppingList(supabase: Client, userId: string): Promise<ShoppingListItem[] | null> {
  // 사용자별 행은 RLS에 더해 user_id로 한 번 더 제한한다. 한 번에 여러 개를 담아도 순서가 고정되게 번호로 한 번 더 정렬한다
  const result = await fetchAllRows((from, to) =>
    supabase
      .from("shopping_list")
      .select("ingredient_id, added_at, ingredients (name)", { count: "exact" })
      .eq("user_id", userId)
      .order("added_at")
      .order("ingredient_id")
      .range(from, to),
  );
  if (result.error) {
    console.error("장보기 목록: 읽기 실패", result.error);
    return null;
  }
  return result.data.map((row) => ({ ingredientId: row.ingredient_id, name: row.ingredients.name, addedAt: row.added_at }));
}

/**
 * 못 먹는 재료로 바꾼 재료를 장보기 목록에서도 뺀다. 재료 설정을 저장한 뒤 부른다.
 * 묶음(해산물 등)에 든 재료는 코드(excluded-groups.ts)에 있어서 DB 트리거로는 알 수 없다.
 * 빼지 못해도 재료 설정은 이미 저장됐으므로 기록만 남긴다.
 */
export async function removeExcludedFromShoppingList(
  supabase: Client,
  userId: string,
  excludedIds: readonly number[],
  groups: readonly ExcludedGroupRow[],
): Promise<void> {
  const items = await readShoppingList(supabase, userId);
  if (!items || items.length === 0) return;
  const excluded = new Set(resolveExcludedIds(excludedIds, groups, items.map(({ ingredientId, name }) => ({ id: ingredientId, name }))));
  const ids = items.flatMap(({ ingredientId }) => (excluded.has(ingredientId) ? [ingredientId] : []));
  if (ids.length === 0) return;
  const { error } = await supabase.from("shopping_list").delete().eq("user_id", userId).in("ingredient_id", ids);
  if (error) console.error("장보기 목록: 못 먹는 재료 빼기 실패", error);
}
