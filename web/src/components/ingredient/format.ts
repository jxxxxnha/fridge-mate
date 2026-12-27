import { formatDaysLeft } from "@/lib/expiry";

// 남은 날 표기(formatDaysLeft)는 알림 문구도 같이 쓰게 @/lib/expiry에 있다 (FIX-3).

/** 0.5, 1, 1.25처럼 필요한 만큼만 소수점을 보여 준다 */
export function formatQuantity(quantity: number): string {
  return String(Math.round(quantity * 100) / 100);
}

/** "2026-12-28" → "12/28까지". 모르면 "소비기한 미등록" (재료 카드와 같은 말). 묶음 목록 창과 "이미 있는 재료" 창이 같이 쓴다 */
export function formatUntil(expiresAt: string | null): string {
  if (expiresAt === null) return formatDaysLeft(null);
  const [, month, day] = expiresAt.split("-").map(Number);
  return `${month}/${day}까지`;
}
