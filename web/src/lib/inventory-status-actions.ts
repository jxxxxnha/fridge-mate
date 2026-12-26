"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { recordEvent } from "@/lib/event-log";
import { createClient } from "@/lib/supabase/server";

// 다 먹음·버림 처리와 되돌리기 (FRIDGE-3).
// 행을 지우지 않고 상태(status)와 처리 시각(finished_at)만 바꾼다 (설계 문서 5장).
// DB 제약 때문에 둘은 늘 같이 바꾼다: 있음이면 시각이 비고, 아니면 시각이 있어야 한다 (DB-1).

/** 처리할 때 고르는 상태 (설계 문서 6-3) */
export type FinishStatus = "consumed" | "discarded";

/** 처리·되돌리기에 실패했을 때. 화면은 이유에 맞는 다음 행동 버튼을 같이 보여 준다 */
export type StatusFailure = {
  ok: false;
  message: string;
  /** 로그인이 풀렸다. [로그인] */
  needsLogin?: boolean;
  /** 남의 재료이거나 이미 처리했다. [냉장고] */
  notFound?: boolean;
};

export type FinishResult = { ok: true; name: string } | StatusFailure;

export type RestoreResult = { ok: true } | StatusFailure;

function isFinishStatus(value: unknown): value is FinishStatus {
  return value === "consumed" || value === "discarded";
}

function isInventoryId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

async function getUserId(): Promise<
  | { supabase: Awaited<ReturnType<typeof createClient>>; userId: string; message: null }
  | { supabase: null; userId: null; message: string; needsLogin: boolean }
> {
  const supabase = await createClient();
  // user_id는 요청 값이 아니라 로그인 세션에서 가져온다
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (isAuthRetryableFetchError(error)) {
    console.error("재료 처리: 인증 서버 일시 장애", error.status);
    return { supabase: null, userId: null, message: "처리 실패", needsLogin: false };
  }
  if (!user) return { supabase: null, userId: null, message: "로그인 필요", needsLogin: true };
  return { supabase, userId: user.id, message: null };
}

/** 있음 상태인 내 재료를 다 먹음 또는 버림으로 바꾼다 */
export async function finishInventoryItem(
  inventoryId: number,
  status: FinishStatus,
): Promise<FinishResult> {
  // Server Action은 화면 밖에서도 부를 수 있어서 받은 값을 다시 본다
  if (!isInventoryId(inventoryId) || !isFinishStatus(status)) {
    return { ok: false, message: "처리 실패" };
  }
  const auth = await getUserId();
  if (auth.userId === null) return { ok: false, message: auth.message, needsLogin: auth.needsLogin };
  const { supabase, userId } = auth;

  // 남의 재료와 이미 처리한 재료는 고친 행이 없다
  const { data, error } = await supabase
    .from("inventory")
    .update({ status, finished_at: new Date().toISOString() })
    .eq("id", inventoryId)
    .eq("user_id", userId)
    .eq("status", "active")
    .select("ingredients (name)");
  if (error) {
    console.error("재료 처리: 저장 실패", error);
    return { ok: false, message: "처리 실패" };
  }
  // 다른 탭이나 기기에서 이미 처리했다. 이 탭이 기억해 둔 목록에는 아직 남아 있으니 새로 그리게 한다
  if (data.length === 0) {
    revalidatePath("/fridge", "layout");
    revalidatePath("/home");
    revalidatePath("/my");
    return { ok: false, message: "찾을 수 없음", notFound: true };
  }

  // 마이페이지의 냉털 성공과 소비 기록 캘린더도 이 상태로 센다
  revalidatePath("/fridge", "layout");
  revalidatePath("/home");
  revalidatePath("/my");
  // 응답을 보낸 뒤에 기록한다 (LOG-3). 되돌리면 inventory_restored가 따로 남는다
  after(() =>
    recordEvent(
      status === "consumed"
        ? { event_name: "inventory_consumed", properties: { inventory_id: inventoryId } }
        : { event_name: "inventory_discarded", properties: { inventory_id: inventoryId } },
    ),
  );
  return { ok: true, name: data[0].ingredients.name };
}

/**
 * 방금 처리한 재료를 있음으로 되돌린다. 처리 시각을 비운다.
 * 처리할 때 고른 상태와 같을 때만 되돌린다. 다른 곳에서 이미 되돌렸으면 고친 행이 없다.
 */
export async function restoreInventoryItem(
  inventoryId: number,
  status: FinishStatus,
): Promise<RestoreResult> {
  if (!isInventoryId(inventoryId) || !isFinishStatus(status)) {
    return { ok: false, message: "되돌리기 실패" };
  }
  const auth = await getUserId();
  if (auth.userId === null) {
    return auth.needsLogin
      ? { ok: false, message: auth.message, needsLogin: true }
      : { ok: false, message: "되돌리기 실패" };
  }
  const { supabase, userId } = auth;

  const { data, error } = await supabase
    .from("inventory")
    .update({ status: "active", finished_at: null })
    .eq("id", inventoryId)
    .eq("user_id", userId)
    .eq("status", status)
    .select("id");
  if (error) {
    console.error("재료 되돌리기: 저장 실패", error);
    return { ok: false, message: "되돌리기 실패" };
  }
  // 고친 행이 없다. 다른 탭에서 이미 되돌렸거나 상태가 바뀌었다. 목록을 지금 상태로 다시 그린다
  if (data.length === 0) {
    revalidatePath("/fridge", "layout");
    revalidatePath("/home");
    revalidatePath("/my");
    const { data: row, error: readError } = await supabase
      .from("inventory")
      .select("status")
      .eq("id", inventoryId)
      .eq("user_id", userId)
      .maybeSingle();
    if (readError) {
      console.error("재료 되돌리기: 상태 읽기 실패", readError);
      return { ok: false, message: "되돌리기 실패" };
    }
    // 이미 있음으로 돌아와 있으면 바라던 상태라 성공으로 본다
    if (row?.status === "active") return { ok: true };
    // 다시 시도해도 되돌릴 수 없다 (다른 상태로 바뀜). 화면은 [다시 시도]를 주지 않는다
    return { ok: false, message: "찾을 수 없음", notFound: true };
  }

  // 목록이 다시 그려져 재료가 정렬 순서대로 원래 자리에 돌아온다. 마이페이지 기록에서도 빠진다
  revalidatePath("/fridge", "layout");
  revalidatePath("/home");
  revalidatePath("/my");
  // 실수로 누른 다 먹음·버림을 분석에서 뺄 수 있게 남긴다 (LOG-3).
  // 다른 탭에서 이미 되돌린 경우(위의 고친 행이 없을 때)는 그쪽에서 남겼으니 남기지 않는다
  after(() =>
    recordEvent({ event_name: "inventory_restored", properties: { inventory_id: inventoryId, previous_status: status } }),
  );
  return { ok: true };
}
