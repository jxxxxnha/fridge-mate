"use server";

import { revalidatePath } from "next/cache";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { toIdList } from "@/lib/ingredient-id-list";
import { createClient } from "@/lib/supabase/server";

// 장보기 목록에 담기와 빼기. 장보기 화면(02-5, 02-5-1, 02-6)과 담은 뒤 알림의 [되돌리기]가 부른다.

export type ShoppingListResult = { ok: true } | { ok: false; message: string; needsLogin?: boolean };

const NEEDS_LOGIN: ShoppingListResult = { ok: false, message: "로그인 필요", needsLogin: true };

async function getUser() {
  const supabase = await createClient();
  // user_id는 요청 값이 아니라 로그인 세션에서 가져온다
  const { data, error } = await supabase.auth.getUser();
  // 인증 서버의 잠깐 장애는 로그인 문제가 아니다 (재료 수정과 같은 기준)
  if (isAuthRetryableFetchError(error)) {
    console.error("장보기 목록: 인증 서버 일시 장애", error.status);
    return { supabase, userId: null, needsLogin: false };
  }
  return { supabase, userId: data.user?.id ?? null, needsLogin: !data.user };
}

function refreshScreens() {
  revalidatePath("/home");
  revalidatePath("/shopping");
  revalidatePath("/shopping/search");
  revalidatePath("/shopping/recipes");
}

/**
 * 재료를 고른 순서대로 목록 끝에 담는다. 이미 담긴 재료는 그대로 둔다.
 * addedAt은 방금 뺀 재료 하나를 되돌릴 때만 넘긴다. 원래 담은 시각이라 제자리로 돌아온다
 */
export async function addToShoppingList(ingredientIds: unknown, addedAt?: unknown): Promise<ShoppingListResult> {
  const failed: ShoppingListResult = { ok: false, message: addedAt === undefined ? "담기 실패" : "되돌리기 실패" };
  // Server Action은 화면 밖에서도 부를 수 있어서 받은 값을 다시 본다
  const ids = toIdList(ingredientIds);
  if (!ids || ids.length === 0) return failed;
  const start = addedAt === undefined ? Date.now() : typeof addedAt === "string" ? Date.parse(addedAt) : NaN;
  // 앞으로의 시각을 받으면 그 뒤에 담은 재료보다 늘 뒤에 놓인다
  if (!Number.isFinite(start) || start > Date.now()) return failed;

  const { supabase, userId, needsLogin } = await getUser();
  if (userId === null) return needsLogin ? NEEDS_LOGIN : failed;

  const { error } = await supabase.from("shopping_list").upsert(
    // 한 번에 담은 재료도 고른 순서대로 보이게 1ms씩 띄운다. 되돌리기는 DB에 있던 글자를 그대로 넣는다
    ids.map((ingredient_id, index) => ({
      user_id: userId,
      ingredient_id,
      added_at: ids.length === 1 && typeof addedAt === "string" ? addedAt : new Date(start + index).toISOString(),
    })),
    { onConflict: "user_id,ingredient_id", ignoreDuplicates: true },
  );
  if (error) {
    console.error("장보기 목록: 담기 실패", error);
    return failed;
  }
  refreshScreens();
  return { ok: true };
}

/** 재료 하나를 목록에서 뺀다. 이미 빠져 있어도 바라던 상태라 성공으로 본다 */
export async function removeFromShoppingList(ingredientId: unknown): Promise<ShoppingListResult> {
  const failed: ShoppingListResult = { ok: false, message: "빼기 실패" };
  const ids = toIdList([ingredientId]);
  if (!ids || ids.length !== 1) return failed;

  const { supabase, userId, needsLogin } = await getUser();
  if (userId === null) return needsLogin ? NEEDS_LOGIN : failed;

  const { error } = await supabase.from("shopping_list").delete().eq("user_id", userId).eq("ingredient_id", ids[0]);
  if (error) {
    console.error("장보기 목록: 빼기 실패", error);
    return failed;
  }
  refreshScreens();
  return { ok: true };
}
