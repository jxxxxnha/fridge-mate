"use server";

import { revalidatePath } from "next/cache";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { NOTIFY_DAYS_BEFORE, NOTIFY_HOURS } from "@/lib/notification-settings";
import { createClient } from "@/lib/supabase/server";

// 알림 시각과 시작 일수 저장 (MY-2). 설정 화면에서 값을 고를 때마다 부른다.
// 켜기와 끄기는 기기마다 달라서 여기서 하지 않고 /api/push-subscriptions가 한다 (NOTI-3).

export type SaveResult =
  | { status: "saved" }
  | {
      status: "error";
      message: string;
      /** 로그인하지 않아 거절했는지. 화면이 [로그인] 버튼을 보여 준다 */
      needsLogin?: boolean;
    };

const SAVE_FAILED: SaveResult = { status: "error", message: "저장 실패" };

export async function saveNotifyHour(hour: number): Promise<SaveResult> {
  if (!NOTIFY_HOURS.includes(hour)) return SAVE_FAILED;
  return save({ notify_hour: hour });
}

export async function saveNotifyDaysBefore(days: number): Promise<SaveResult> {
  if (!NOTIFY_DAYS_BEFORE.includes(days)) return SAVE_FAILED;
  return save({ notify_days_before: days });
}

// 고른 칸 하나만 고친다. 다른 기기에서 바꾼 나머지 칸을 옛 값으로 덮어쓰지 않기 위해서다
async function save(
  values: { notify_hour: number } | { notify_days_before: number },
): Promise<SaveResult> {
  const supabase = await createClient();
  const { data, error: authError } = await supabase.auth.getUser();
  // 인증 서버의 잠깐 장애는 로그인 문제가 아니다 (재료 수정과 같은 기준)
  if (isAuthRetryableFetchError(authError)) {
    console.error("알림 설정: 인증 서버 일시 장애", authError.status);
    return SAVE_FAILED;
  }
  if (!data.user) return { status: "error", message: "로그인 필요", needsLogin: true };

  const { data: saved, error } = await supabase
    .from("profiles")
    .update(values)
    .eq("id", data.user.id)
    .select("id")
    .maybeSingle();
  // 고친 행이 없으면(profiles 행 없음) 오류 없이 null이 온다. 저장된 것처럼 보이지 않게 실패로 본다
  if (error || !saved) {
    console.error("알림 설정: 저장 실패", error?.code ?? "profiles 행 없음");
    return SAVE_FAILED;
  }

  // 나갔다가 다시 들어왔을 때 옛 값이 보이지 않게, 브라우저가 기억해 둔 화면을 버린다
  revalidatePath("/my/notifications");
  return { status: "saved" };
}
