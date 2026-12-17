// 이 기기의 알림이 지금 로그인한 사람의 것인지 확인한다 (NOTI-3): POST /api/push-subscriptions/check
// 본문은 { endpoint }. 이 기기의 알림이 꺼져 있으면 endpoint는 null이다. 다른 계정의 것으로 남아 있으면 그 행을 지운다.
// 돌려주는 값: { ok: true, mine, others, turnedOff } 또는 { ok: false, reason }
// - mine: false면 화면이 브라우저 쪽 알림도 끈다
// - others: 알림을 켠 본인의 다른 기기가 있는지. 알림 설정 화면이 쓴다 (MY-2)
// - turnedOff: 누구의 행도 남아 있지 않은지. 다른 기기에서 [모든 기기 끄기]를 한 경우다. 화면이 알림을 켤지 다시 묻지 않는다

import { isPushEndpoint } from "@/lib/push/types";
import { createAdminClient } from "@/lib/supabase/admin";

import { endpointOf, fail, readRequest } from "../common";

export async function POST(request: Request) {
  const { supabase, userId, body, failure } = await readRequest(request);
  if (failure) return failure;

  const endpoint = endpointOf(body);
  if (endpoint !== null && !isPushEndpoint(endpoint)) return fail("bad_request");

  const { data, error } = await supabase
    .from("push_subscriptions")
    .select("endpoint")
    .eq("user_id", userId);
  if (error) {
    console.error("알림 기기: 확인 실패", error.code);
    return fail("error");
  }
  const others = data.some((row) => row.endpoint !== endpoint);
  const mine = data.some((row) => row.endpoint === endpoint);
  if (mine || endpoint === null) return Response.json({ ok: true, mine, others, turnedOff: false });

  // 앞사람(다른 계정)의 행은 RLS로 지울 수 없어서 관리용 연결을 쓴다. 본인 행은 건드리지 않는다.
  // 기기 주소는 그 기기만 아는 긴 무작위 값이라, 주소를 보낸 사람이 지금 그 기기를 쓰고 있다고 본다
  const { data: deleted, error: deleteError } = await createAdminClient()
    .from("push_subscriptions")
    .delete()
    .eq("endpoint", endpoint)
    .neq("user_id", userId)
    .select("id");
  // 지우지 못해도 브라우저 쪽을 끄면 앞사람의 알림은 오지 않으니 그대로 알려 준다
  if (deleteError) console.error("알림 기기: 앞사람 기기 지우기 실패", deleteError.code);
  return Response.json({ ok: true, mine: false, others, turnedOff: deleted?.length === 0 });
}
