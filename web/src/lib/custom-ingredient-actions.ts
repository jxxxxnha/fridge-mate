"use server";

import { revalidatePath } from "next/cache";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { nameProblem, type CustomIngredientInput } from "@/lib/custom-ingredient";
import type { ReviewIngredient } from "@/lib/review-draft";
import { createClient } from "@/lib/supabase/server";

// 사전에 없는 재료를 직접 추가한다 (#303). 직접 입력과 인식 결과 확인 화면이 부른다.
// 이름이 겹치는지와 개수 제한은 DB 함수 add_custom_ingredient가 본다.
// 사용자가 친 이름은 서버 기록에 남기지 않는다. 그래서 오류도 번호만 적는다.

export type AddIngredientResult =
  | { ok: true; ingredient: ReviewIngredient }
  | { ok: false; message: string; needsLogin?: boolean };

const DB_ERROR_MESSAGE: Record<string, string> = {
  "22023": "추가할 수 없는 이름",
  "54000": "재료는 100개까지 추가 가능",
};

export async function addCustomIngredient(input: CustomIngredientInput): Promise<AddIngredientResult> {
  const values = [input?.name, input?.category, input?.defaultUnit, input?.storageType];
  if (!values.every((value) => typeof value === "string")) return { ok: false, message: "추가 실패" };
  const problem = nameProblem(input.name);
  if (problem) return { ok: false, message: problem };

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (isAuthRetryableFetchError(authError)) {
    console.error("재료 추가: 인증 서버 일시 장애", authError.status);
    return { ok: false, message: "추가 실패" };
  }
  if (!user) return { ok: false, message: "로그인 필요", needsLogin: true };

  const { data, error } = await supabase.rpc("add_custom_ingredient", {
    p_name: input.name,
    p_category: input.category,
    p_default_unit: input.defaultUnit,
    p_storage_type: input.storageType,
  });
  if (error) {
    console.error("재료 추가: 저장 실패", error.code);
    return { ok: false, message: DB_ERROR_MESSAGE[error.code] ?? "추가 실패" };
  }

  // 이미 있는 이름이면(status가 exists) 새로 만들지 않고 그 재료의 번호가 온다. 어느 쪽이든 사전에서 다시 읽는다
  const { ingredient_id: id } = data as { ingredient_id: number };
  const ingredient = await supabase
    .from("ingredients")
    .select(
      "id, name, default_unit, storage_type, shelf_life_fridge_days, shelf_life_freezer_days, shelf_life_room_days, ingredient_unit_conversions(unit, amount, base_unit)",
    )
    .eq("id", id)
    .single();
  if (ingredient.error) {
    console.error("재료 추가: 사전 읽기 실패", ingredient.error.code);
    return { ok: false, message: "추가 실패" };
  }

  // 재료 설정의 제외 재료 검색에도 나온다
  revalidatePath("/my/ingredients");
  return { ok: true, ingredient: ingredient.data };
}
