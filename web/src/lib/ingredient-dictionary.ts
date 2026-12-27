import "server-only";

import { fetchAllRows } from "@/lib/supabase/fetch-all-rows";
import type { createClient } from "@/lib/supabase/server";

/** 재료 설정과 마이페이지에서 같은 사전으로 묶음에 든 재료를 센다. */
export function getDictionaryIngredients(supabase: Awaited<ReturnType<typeof createClient>>) {
  return fetchAllRows((from, to) =>
    supabase
      .from("ingredients")
      .select("id, name, is_basic_seasoning, is_always_available", { count: "exact" })
      .order("name")
      .range(from, to),
  );
}

/**
 * 재료를 고르는 화면에 넘길 식재료 사전과 다른 이름을 끝까지 읽는다 (온보딩, 재료 설정).
 * 한 번에 읽으면 1000행에서 오류 없이 잘려, 사전에 있는 재료가 검색에 안 나온다.
 */
export async function getIngredientDictionary(supabase: Awaited<ReturnType<typeof createClient>>) {
  const [ingredients, aliases] = await Promise.all([
    getDictionaryIngredients(supabase),
    fetchAllRows((from, to) =>
      supabase
        .from("ingredient_aliases")
        .select("ingredient_id, alias", { count: "exact" })
        .order("id")
        .range(from, to),
    ),
  ]);
  return { ingredients, aliases };
}
