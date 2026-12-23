"use server";

import { revalidatePath } from "next/cache";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { isStorageType } from "@/lib/expiry";
import {
  buildInventoryUpdate,
  isExpiresSource,
  type InventoryEditErrors,
} from "@/lib/inventory-edit";
import { createClient } from "@/lib/supabase/server";

// 재료 수정 저장 (FRIDGE-2). 상세 화면의 폼이 [저장]을 누를 때 직접 부른다.

export type UpdateState =
  | { status: "idle" }
  | {
      status: "error";
      /** 칸마다 보여 줄 이유 */
      errors: InventoryEditErrors;
      /** 칸에 붙지 않는 이유 (로그인, 저장 실패, 찾을 수 없음) */
      message?: string;
      /** 로그인하지 않아 거절했는지. 화면이 [로그인] 버튼을 보여 준다 */
      needsLogin?: boolean;
      /** 남의 재료이거나 이미 다 먹음·버림 처리했다. 화면이 [냉장고] 버튼을 보여 준다 */
      notFound?: boolean;
    }
  | {
      status: "saved";
      /** 저장한 시각(ms) */
      savedAt: number;
    };

export async function updateInventoryItem(
  inventoryId: number,
  _prev: UpdateState,
  formData: FormData,
): Promise<UpdateState> {
  const text = (key: string) => {
    const value = formData.get(key);
    return typeof value === "string" ? value : "";
  };

  if (!Number.isSafeInteger(inventoryId) || inventoryId <= 0) {
    return { status: "error", errors: {}, message: "찾을 수 없음", notFound: true };
  }

  const supabase = await createClient();
  // user_id는 요청 값이 아니라 로그인 세션에서 가져온다
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (isAuthRetryableFetchError(authError)) {
    console.error("재료 수정: 인증 서버 일시 장애", authError.status);
    return { status: "error", errors: {}, message: "저장 실패" };
  }
  if (!user) return { status: "error", errors: {}, message: "로그인 필요", needsLogin: true };

  // 다시 계산의 기준(산 날, 지금 출처)과 사전 기본값은 화면이 보낸 값이 아니라 DB에서 다시 읽는다.
  // 남의 재료와 다 먹음·버림 처리한 재료는 고치지 않는다
  const { data: row, error: readError } = await supabase
    .from("inventory")
    .select(
      "storage_type, purchased_at, created_at, expires_at, expires_source, ingredients (shelf_life_fridge_days, shelf_life_freezer_days, shelf_life_room_days)",
    )
    .eq("id", inventoryId)
    .eq("user_id", user.id)
    .eq("status", "active")
    .maybeSingle();
  if (readError) {
    console.error("재료 수정: 읽기 실패", readError);
    return { status: "error", errors: {}, message: "저장 실패" };
  }
  // 다른 탭이나 기기에서 이미 처리했다. 이 탭이 기억해 둔 목록에는 아직 남아 있으니 새로 그리게 한다
  if (!row) {
    revalidatePath("/fridge", "layout");
    revalidatePath("/home");
    return { status: "error", errors: {}, message: "찾을 수 없음", notFound: true };
  }
  if (!isStorageType(row.storage_type)) {
    console.error("재료 수정: 보관 위치 코드가 맞지 않음", row.storage_type);
    return { status: "error", errors: {}, message: "저장 실패" };
  }

  const result = buildInventoryUpdate(
    {
      storage_type: row.storage_type,
      purchased_at: row.purchased_at,
      created_at: row.created_at,
      expires_at: row.expires_at,
      expires_source: isExpiresSource(row.expires_source) ? row.expires_source : null,
    },
    {
      quantity: text("quantity"),
      unit: text("unit"),
      storageType: text("storage_type"),
      // 화면에서 소비기한 칸을 건드렸을 때만 보낸다
      expiresAt: text("expires_edited") === "1" ? text("expires_at") : null,
    },
    row.ingredients,
  );
  if (!result.ok) return { status: "error", errors: result.errors };

  // updated_at은 DB 트리거가 바꾼다. 읽은 뒤 다른 곳에서 다 먹음 처리했으면 고친 행이 없다
  const { data: updated, error: updateError } = await supabase
    .from("inventory")
    .update(result.update)
    .eq("id", inventoryId)
    .eq("user_id", user.id)
    .eq("status", "active")
    .select("id");
  if (updateError) {
    console.error("재료 수정: 저장 실패", updateError);
    return { status: "error", errors: {}, message: "저장 실패" };
  }
  // 다른 탭이나 기기에서 이미 처리했다. 이 탭이 기억해 둔 목록에는 아직 남아 있으니 새로 그리게 한다
  if (updated.length === 0) {
    revalidatePath("/fridge", "layout");
    revalidatePath("/home");
    return { status: "error", errors: {}, message: "찾을 수 없음", notFound: true };
  }

  // 냉장고 목록, 홈, 이 상세가 고친 값을 보여 주도록 미리 받아 둔 화면을 버린다
  revalidatePath("/fridge", "layout");
  revalidatePath("/home");
  revalidatePath(`/fridge/${inventoryId}`);

  return { status: "saved", savedAt: Date.now() };
}
