"use server";

import { revalidatePath } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { toExcludedGroupKeys, toExcludedGroupRows } from "@/lib/excluded-groups";
import { toIdList } from "@/lib/ingredient-id-list";
import { safeNextPath } from "@/lib/safe-next-path";
import { createClient } from "@/lib/supabase/server";

// 온보딩 저장 (AUTH-3). [완료]를 누르거나, 고른 것이 있을 때(냉장고에서 왔으면 늘) [건너뛰기]를 누르면 화면이 부른다.
// 고른 식재료(냉장고), 양념, 못 먹는 재료, 온보딩 완료 시각을 DB 함수 하나(complete_onboarding)로 한 번에 저장한다.
// 하나라도 실패하면 아무것도 저장되지 않는다 (supabase/migrations/20261228220000_excluded_groups.sql).
// 재료 설정에서 미리 골랐다가 여기서 뺀 양념과 못 먹는 재료는 따로 보내서 지운다. 고른 목록에 없다고 지우지 않는다.
// 온보딩을 열어 둔 사이 다른 기기에서 고른 못 먹는 재료(알레르기일 수 있다)가 말없이 사라지기 때문이다.
// 식재료는 번호만 보낸다. 단위와 보관 위치는 DB 함수가 사전에서 읽는다.
// 등록 기록(registration_completed)은 남기지 않는다. 남기면 직접 입력 횟수가 실제보다 많아진다.

export type OnboardingResult = {
  status: "error";
  message: string;
  /** 로그인하지 않아 거절했는지. 화면이 [로그인] 버튼을 보여 준다 */
  needsLogin?: boolean;
};

export async function completeOnboarding(
  ingredientIds: unknown,
  stapleIds: unknown,
  excludedIds: unknown,
  /** 골라진 채로 보여 줬는데 사용자가 뺀 것 */
  removedStapleIds: unknown,
  removedExcludedIds: unknown,
  /** 마친 뒤 갈 주소. 화면이 보낸 값이라 다시 거른다 */
  next: unknown,
  /** 못 먹는 재료로 새로 고르거나 바꾼 묶음 */
  excludedGroups: unknown,
  /** 골라진 채로 보여 줬는데 사용자가 푼 묶음의 코드 */
  removedGroupKeys: unknown,
): Promise<OnboardingResult> {
  const ingredients = toIdList(ingredientIds);
  const staples = toIdList(stapleIds);
  const excluded = toIdList(excludedIds);
  const removedStaples = toIdList(removedStapleIds);
  const removedExcluded = toIdList(removedExcludedIds);
  const groups = toExcludedGroupRows(excludedGroups);
  const removedGroups = toExcludedGroupKeys(removedGroupKeys);
  if (!ingredients || !staples || !excluded || !removedStaples || !removedExcluded || !groups || !removedGroups)
    return { status: "error", message: "저장 실패" };

  const supabase = await createClient();

  // getUser()는 Supabase 서버에 물어서 확인하므로 쿠키를 꾸며도 통과하지 못한다.
  // DB 함수도 로그인을 다시 확인하지만, 로그인 오류를 먼저 알아보려고 여기서도 묻는다
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "error", message: "로그인 필요", needsLogin: true };

  const { error } = await supabase.rpc("complete_onboarding", {
    p_staple_ids: staples,
    p_excluded_ids: excluded,
    p_ingredient_ids: ingredients,
    p_removed_staple_ids: removedStaples,
    p_removed_excluded_ids: removedExcluded,
    p_excluded_groups: groups,
    p_removed_group_keys: removedGroups,
  });
  if (error) {
    // 28000 로그인 안 함: 위에서 확인한 사이 로그인이 풀린 경우
    if (error.code === "28000") {
      return { status: "error", message: "로그인 필요", needsLogin: true };
    }
    // 22023 받을 수 없는 재료, P0002 profiles 행 없음 등. 사용자가 고칠 수 있는 일이 아니라 모두 저장 실패로 보여 준다
    console.error("온보딩: 저장 실패", error);
    return { status: "error", message: "저장 실패" };
  }

  // 냉장고, 홈, 레시피, 마이페이지가 방금 넣은 재료와 설정으로 다시 그려지도록 브라우저가 기억해 둔 화면을 버린다.
  // redirect는 뒤의 코드를 실행하지 않으므로 그 전에 부른다
  revalidatePath("/fridge", "layout");
  revalidatePath("/home");
  revalidatePath("/recipes");
  revalidatePath("/recipes/[id]", "page");
  revalidatePath("/my");
  revalidatePath("/discover");

  // "saved"와 "already_onboarded"(두 번 누름, 다른 탭에서 이미 마침) 모두 next 주소로 간다. 없으면 홈이다.
  // 온보딩 화면 기록을 그 주소로 바꿔서, 뒤로 가기로 온보딩에 다시 오지 않게 한다
  redirect(safeNextPath(typeof next === "string" ? next : null), RedirectType.replace);
}
