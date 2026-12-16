// 알림 받을 기기 저장과 지우기 (NOTI-3): /api/push-subscriptions
// - POST: 본문은 브라우저의 PushSubscription JSON. 저장하고 확인용 알림을 한 통 보낸다
// - DELETE: 본문이 { endpoint }면 그 기기만, { all: true }면 모든 기기를 지운다 (MY-2). 로그인한 본인 것만 지운다. 이미 없어도 성공이다
// profiles.notify_enabled는 알림을 켠 기기가 하나라도 있는지를 따라간다. 켜면 true, 끄고 남은 기기가 없으면 false다
// 돌려주는 값: { ok: true } 또는 { ok: false, reason }

import { after } from "next/server";

import { sendPush } from "@/lib/push/send";
import { isPushEndpoint, parsePushSubscription } from "@/lib/push/types";
import { createAdminClient } from "@/lib/supabase/admin";

import { endpointOf, fail, readRequest } from "./common";

export async function POST(request: Request) {
  const { supabase, userId, body, failure } = await readRequest(request);
  if (failure) return failure;

  const target = parsePushSubscription(body);
  if (!target) return fail("bad_request");

  // 기기보다 먼저 저장한다. 기기만 저장되면 화면에는 켜짐으로 보이는데 예약 발송(NOTI-5)이 이 사람을 건너뛴다
  const { error: enableError } = await supabase
    .from("profiles")
    .update({ notify_enabled: true })
    .eq("id", userId);
  if (enableError) {
    console.error("알림 기기: 알림 켜기 저장 실패", enableError.code);
    return fail("error");
  }

  // 같은 기기 주소가 이미 있으면 새로 만들지 않고 그 행을 지금 로그인한 사람 것으로 바꾼다.
  // 앞사람(다른 계정)의 행일 수도 있는데 RLS로는 남의 행을 고칠 수 없어서 관리용 연결을 쓴다.
  // user_id는 위에서 확인한 본인 것만 넣는다
  const { error } = await createAdminClient()
    .from("push_subscriptions")
    .upsert({ user_id: userId, ...target }, { onConflict: "endpoint" });
  if (error) {
    console.error("알림 기기: 저장 실패", error.code);
    return fail("error");
  }

  // 켜자마자 이 기기에서 알림이 오는지 알 수 있게 한 통 보낸다. 응답을 기다리게 하지 않는다
  after(() => sendPush(target, { title: "소비기한 알림 켜짐", body: "", url: "/" }));
  return Response.json({ ok: true });
}

export async function DELETE(request: Request) {
  const { supabase, userId, body, failure } = await readRequest(request);
  if (failure) return failure;

  let devices = supabase.from("push_subscriptions").delete().eq("user_id", userId);
  if ((body as { all?: unknown } | null)?.all !== true) {
    const endpoint = endpointOf(body);
    if (!isPushEndpoint(endpoint)) return fail("bad_request");
    devices = devices.eq("endpoint", endpoint);
  }
  const { error } = await devices;
  if (error) {
    console.error("알림 기기: 지우기 실패", error.code);
    return fail("error");
  }

  // 기기를 지웠으니 알림은 이미 오지 않는다. 아래가 실패해도 끄기는 성공이다
  const { data: left, error: leftError } = await supabase
    .from("push_subscriptions")
    .select("id")
    .eq("user_id", userId)
    .limit(1);
  if (leftError) {
    console.error("알림 기기: 남은 기기 확인 실패", leftError.code);
  } else if (left.length === 0) {
    const { error: disableError } = await supabase
      .from("profiles")
      .update({ notify_enabled: false })
      .eq("id", userId);
    if (disableError) console.error("알림 기기: 알림 끄기 저장 실패", disableError.code);
  }
  return Response.json({ ok: true });
}
