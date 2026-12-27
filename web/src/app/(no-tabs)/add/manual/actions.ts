"use server";

import { revalidatePath } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { after } from "next/server";
import { afterRegisterPath } from "@/lib/after-register";
import { flowIdOrNew, recordEvent } from "@/lib/event-log";
import { getTodayKST } from "@/lib/expiry";
import { createClient } from "@/lib/supabase/server";
import {
  buildInventoryDraft,
  type ManualEntryErrors,
} from "@/lib/manual-entry";

// 직접 입력 저장 (ADD-2). 화면의 폼이 useActionState로 부른다.

export type SaveState =
  | { status: "idle" }
  | {
      status: "error";
      /** 칸마다 보여 줄 이유 */
      errors: ManualEntryErrors & { ingredient?: string };
      /** 칸에 붙지 않는 이유 (로그인, 저장 실패) */
      message?: string;
      /** 로그인하지 않아 거절했는지. 화면이 [로그인] 버튼을 보여 준다 */
      needsLogin?: boolean;
    }
  | {
      status: "saved";
      /** 방금 저장한 재료 이름. "대파 저장됨"으로 보여 준다 */
      name: string;
      /** 저장할 때마다 바뀌는 값. 화면이 폼을 비우는 기준으로 쓴다 */
      savedAt: number;
    };

export async function saveManualEntry(
  _prev: SaveState,
  formData: FormData,
): Promise<SaveState> {
  const text = (key: string) => {
    const value = formData.get(key);
    return typeof value === "string" ? value : "";
  };

  const supabase = await createClient();

  // user_id는 요청 값이 아니라 로그인 세션에서 가져온다.
  // getUser()는 Supabase 서버에 물어서 확인하므로 쿠키를 꾸며도 통과하지 못한다.
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "error", errors: {}, message: "로그인 필요", needsLogin: true };

  const ingredientId = Number(text("ingredient_id"));
  if (!Number.isInteger(ingredientId) || ingredientId <= 0) {
    return { status: "error", errors: { ingredient: "재료를 고르지 않음" } };
  }

  // 소비기한 기본값은 화면이 보낸 값이 아니라 사전에서 다시 읽어 계산한다
  const { data: ingredient, error: ingredientError } = await supabase
    .from("ingredients")
    .select("name, shelf_life_fridge_days, shelf_life_freezer_days, shelf_life_room_days")
    .eq("id", ingredientId)
    .maybeSingle();
  if (ingredientError) {
    console.error("직접 입력: 사전 읽기 실패", ingredientError);
    return { status: "error", errors: {}, message: "저장 실패" };
  }
  if (!ingredient) {
    return { status: "error", errors: { ingredient: "사전에 없는 재료" } };
  }

  const result = buildInventoryDraft(
    {
      quantity: text("quantity"),
      unit: text("unit"),
      storageType: text("storage_type"),
      purchasedAt: text("purchased_at"),
      expiresAt: text("expires_at"),
    },
    ingredient,
    getTodayKST(),
  );
  if (!result.ok) return { status: "error", errors: result.errors };

  // 같은 곳·같은 재료·같은 단위에 소비기한까지 같은 묶음이 있으면 새 줄 대신 그 묶음에 양을 더한다 (같은 재료 묶음 규칙 5-2).
  // 직접 입력은 소비기한을 다 넣으므로 묻는 창을 띄우지 않는다. 기한이 지난 묶음에는 더하지 않는다 (DB 함수 save_manual_entry)
  const { error: saveError } = await supabase.rpc("save_manual_entry", {
    p_entry: { ...result.draft, ingredient_id: ingredientId },
  });
  if (saveError) {
    console.error("직접 입력: 저장 실패", saveError);
    return { status: "error", errors: {}, message: "저장 실패" };
  }

  // 냉장고 목록과 홈이 방금 저장한 재료를 보여 주도록 미리 받아 둔 화면을 버린다.
  // redirect는 뒤의 코드를 실행하지 않으므로 그 전에 부른다 (Next.js 문서 mutating-data).
  revalidatePath("/fridge", "layout");
  revalidatePath("/home");

  // 응답을 보낸 뒤에 기록한다 (LOG-3). redirect로 끝나도 실행된다
  const flowId = flowIdOrNew(text("flow_id"));
  after(() =>
    recordEvent({
      event_name: "registration_completed",
      properties: { flow_id: flowId, source: "manual", recognition_wait_ms: null, item_count: 1, edits: null },
    }),
  );

  // "저장하고 끝내기"는 냉장고로 간다. 폼 화면 기록을 냉장고로 바꿔서, 뒤로 가기로 폼에 다시 오지 않게 한다.
  // "저장하고 하나 더"로 여러 개를 넣었어도 마지막에 저장한 재료만 보고, 실온이면 실온 칸으로 간다
  if (text("intent") === "done") redirect(afterRegisterPath([result.draft.storage_type]), RedirectType.replace);

  return { status: "saved", name: ingredient.name, savedAt: Date.now() };
}
