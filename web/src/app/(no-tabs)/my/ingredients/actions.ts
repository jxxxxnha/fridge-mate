"use server";

import { revalidatePath } from "next/cache";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { toExcludedGroupRows } from "@/lib/excluded-groups";
import { toIdList } from "@/lib/ingredient-id-list";
import { removeExcludedFromShoppingList } from "@/lib/shopping-list";
import { createClient } from "@/lib/supabase/server";

// 재료 설정 저장 (MY-3). 마이페이지의 재료 설정에서 [저장]을 누르면 화면이 부른다.
// 보유 양념, 제외 재료와 묶음을 DB 함수 하나(update_ingredient_prefs)로 한 번에 바꾼다.
// 하나라도 실패하면 아무것도 바뀌지 않는다 (supabase/migrations/20261228220000_excluded_groups.sql).

export type SaveResult =
  | { status: "saved" }
  | {
      status: "error";
      message: string;
      /** 로그인하지 않아 거절했는지. 화면이 [로그인] 버튼을 보여 준다 */
      needsLogin?: boolean;
    };

const SAVE_FAILED: SaveResult = { status: "error", message: "저장 실패" };
const NEEDS_LOGIN: SaveResult = { status: "error", message: "로그인 필요", needsLogin: true };

export async function saveIngredientPrefs(
  stapleIds: unknown,
  excludedIds: unknown,
  /** 고른 묶음 전체. 저장된 묶음을 이 목록과 똑같이 맞춘다 */
  excludedGroups: unknown,
): Promise<SaveResult> {
  const staples = toIdList(stapleIds);
  const excluded = toIdList(excludedIds);
  const groups = toExcludedGroupRows(excludedGroups);
  if (!staples || !excluded || !groups) return SAVE_FAILED;

  const supabase = await createClient();
  // DB 함수도 로그인을 다시 확인하지만, 로그인 오류를 먼저 알아보려고 여기서도 묻는다 (온보딩 저장과 같다)
  const { data, error: authError } = await supabase.auth.getUser();
  // 인증 서버의 잠깐 장애는 로그인 문제가 아니다 (재료 수정과 같은 기준)
  if (isAuthRetryableFetchError(authError)) {
    console.error("재료 설정: 인증 서버 일시 장애", authError.status);
    return SAVE_FAILED;
  }
  if (!data.user) return NEEDS_LOGIN;

  const { error } = await supabase.rpc("update_ingredient_prefs", {
    p_staple_ids: staples,
    p_excluded_ids: excluded,
    p_excluded_groups: groups,
  });
  if (error) {
    // 28000 로그인 안 함: 위에서 확인한 사이 로그인이 풀린 경우
    if (error.code === "28000") return NEEDS_LOGIN;
    // 22023 사전에 없는 재료, P0002 profiles 행 없음 등. 사용자가 고칠 수 있는 일이 아니라 모두 저장 실패로 보여 준다
    console.error("재료 설정: 저장 실패", error);
    return SAVE_FAILED;
  }

  await removeExcludedFromShoppingList(supabase, data.user.id, excluded, groups);

  // 추천 목록, 홈의 추천, 레시피 상세가 바뀐 설정으로 다시 계산되도록, 브라우저가 기억해 둔 화면을 버린다.
  // 마이페이지의 재료 설정 카드도 바뀐 설정을 보여 줘야 해서 같이 버린다
  revalidatePath("/my/ingredients");
  // 온보딩 전에 골랐으면 온보딩에 골라진 채로 나와야 한다
  revalidatePath("/onboarding");
  revalidatePath("/discover");
  revalidatePath("/recipes");
  revalidatePath("/shopping");
  revalidatePath("/home");
  revalidatePath("/recipes/[id]", "page");
  revalidatePath("/my");
  return { status: "saved" };
}
