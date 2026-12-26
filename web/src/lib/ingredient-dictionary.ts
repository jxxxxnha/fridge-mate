import "server-only";

import { fetchAllRows } from "@/lib/supabase/fetch-all-rows";
import type { createClient } from "@/lib/supabase/server";

/**
 * 재료를 고르는 화면에 넘길 식재료 사전과 다른 이름을 끝까지 읽는다 (온보딩, 재료 설정).
 * 한 번에 읽으면 1000행에서 오류 없이 잘려, 사전에 있는 재료가 검색에 안 나온다.
 */
export async function getIngredientDictionary(supabase: Awaited<ReturnType<typeof createClient>>) {
  const [ingredients, aliases] = await Promise.all([
    // 화면에 이름순으로 보인다. 이름은 겹치지 않아서 나눠 읽어도 순서가 같다
    fetchAllRows((from, to) =>
      supabase
        .from("ingredients")
        .select("id, name, is_basic_seasoning, is_always_available", { count: "exact" })
        .order("name")
        .range(from, to),
    ),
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
