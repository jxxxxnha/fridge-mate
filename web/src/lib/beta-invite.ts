// 베타 초대 코드 (BETA-6, 결정 로그 L2-4). proxy, 로그인 콜백, 코드 입력 화면이 같이 쓴다.
// 기준은 profiles.invited_at이고, 같은 표시가 로그인 토큰의 app_metadata.beta_invited에도 들어 있다
// (supabase/migrations/20261219120000_beta_invite_codes.sql). proxy는 토큰만 봐서 요청마다 DB를 읽지 않는다.

import { DEFAULT_AFTER_LOGIN } from "@/lib/safe-next-path"

export const INVITE_PATH = "/invite"

/**
 * 초대 코드를 받을지. 환경 변수 BETA_INVITE_REQUIRED가 "false"일 때만 끈다.
 * 넣는 것을 잊어도 막히는 쪽으로 둔다. 미리보기(Vercel Preview)와 각자 web/.env.local에서 false로 끈다
 */
export function isInviteRequired(value: string | undefined = process.env.BETA_INVITE_REQUIRED): boolean {
  return value?.trim().toLowerCase() !== "false"
}

/** 로그인 토큰(getClaims의 claims)에 초대 표시가 있는지 */
export function hasInviteClaim(claims: { app_metadata?: unknown } | null | undefined): boolean {
  const meta = claims?.app_metadata
  return typeof meta === "object" && meta !== null && (meta as Record<string, unknown>).beta_invited === true
}

/** 코드 입력 화면 주소. 넣은 뒤 돌아갈 주소(safeNextPath를 거친 값)를 ?next=로 붙인다. 냉장고면 붙이지 않는다 */
export function invitePath(next: string): string {
  if (next === DEFAULT_AFTER_LOGIN) return INVITE_PATH
  return `${INVITE_PATH}?${new URLSearchParams({ next })}`
}

/**
 * 초대되지 않은 사람도 들어올 수 있는 주소. 이 아래 주소도 포함한다.
 * 코드 입력 화면, 로그인, 실수로 만든 계정을 지울 수 있게 탈퇴 화면, 그리고 로그인 없이도 열리는 처리방침 (PRIV-3)
 */
const OPEN_TO_UNINVITED = [INVITE_PATH, "/login", "/auth/callback", "/my/withdraw", "/privacy"]

export type InviteGate = "pass" | "redirect" | "forbidden"

/**
 * 로그인한 사람의 요청을 초대 여부로 거를지 정한다. proxy가 부른다.
 * - pass: 그대로 통과
 * - redirect: 화면 요청. 코드 입력 화면으로 보낸다
 * - forbidden: API 요청. 403으로 거절한다
 * Server Action(GET이 아닌 화면 요청)은 통과시킨다. 다른 화면으로 보내면 폼이 응답을 읽지 못한다 (proxy.ts의 로그인 확인과 같다).
 * AI 비용이 드는 분석은 API(/api/recognitions/analyze)라서 여기서 막힌다
 */
export function inviteGate({
  pathname,
  method,
  invited,
  required,
}: {
  pathname: string
  method: string
  invited: boolean
  required: boolean
}): InviteGate {
  if (!required || invited) return "pass"
  if (OPEN_TO_UNINVITED.some((path) => pathname === path || pathname.startsWith(`${path}/`))) return "pass"
  if (pathname === "/api" || pathname.startsWith("/api/")) return "forbidden"
  if (method !== "GET" && method !== "HEAD") return "pass"
  return "redirect"
}
