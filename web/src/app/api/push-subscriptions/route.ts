// 알림 받을 기기 저장과 지우기 (NOTI-3): /api/push-subscriptions
// - POST: 본문은 브라우저의 PushSubscription JSON. 저장하고 확인용 알림을 한 통 보낸다
// - DELETE: 본문이 { endpoint }면 그 기기만, { all: true }면 모든 기기를 지운다 (MY-2). 로그인한 본인 것만 지운다. 이미 없어도 성공이다
// 이 기기에 알림이 오는지는 이 표에 행이 있는지로만 정한다. 알림 종류별 켜기·끄기는 profiles에 따로 있다 (설계 문서 6-3)
// 돌려주는 값: { ok: true } 또는 { ok: false, reason }

import { after } from "next/server";

import { sendPush } from "@/lib/push/send";
import { isPushEndpoint, parsePushSubscription } from "@/lib/push/types";
import { createAdminClient } from "@/lib/supabase/admin";

import { endpointOf, fail, readRequest } from "./common";

export async function POST(request: Request) {
  const { userId, body, failure } = await readRequest(request);
  if (failure) return failure;

  const target = parsePushSubscription(body);
  if (!target) return fail("bad_request");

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
  return Response.json({ ok: true });
}
