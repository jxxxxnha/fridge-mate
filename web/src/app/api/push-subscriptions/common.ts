// 알림 기기 API 두 곳(route.ts, check/route.ts)이 같이 쓰는 로그인 확인, 본문 읽기, 실패 응답 (NOTI-3)

import "server-only";

import { isAuthRetryableFetchError } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";

type FailureReason = "not_logged_in" | "bad_request" | "error";

const FAILURE_STATUS: Record<FailureReason, number> = {
  not_logged_in: 401,
  bad_request: 400,
  error: 500,
};

export function fail(reason: FailureReason) {
  return Response.json({ ok: false, reason }, { status: FAILURE_STATUS[reason] });
}

/**
 * 로그인한 사람과 본문을 읽는다. 로그인을 확인하지 못하면 그대로 돌려줄 응답이 failure에 들어 있다.
 * 인증 서버 일시 장애는 "오류", 로그인이 없으면 401이다 (분석 요청과 같은 기준). 본문이 JSON이 아니면 body는 null이다.
 */
export async function readRequest(request: Request) {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (isAuthRetryableFetchError(error)) {
    console.error("알림 기기: 인증 서버 일시 장애", error.status);
    return { failure: fail("error") };
  }
  if (!data.user) return { failure: fail("not_logged_in") };

  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    // 아래에서 양식을 확인할 때 걸러진다
  }
  return { supabase, userId: data.user.id, body };
}

/** 본문 { endpoint }에서 기기 주소를 꺼낸다. 없으면 undefined */
export function endpointOf(body: unknown): unknown {
  return (body as { endpoint?: unknown } | null)?.endpoint;
}
