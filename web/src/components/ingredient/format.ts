// 남은 날 표기(formatDaysLeft)는 알림 문구도 같이 쓰게 @/lib/expiry에 있다 (FIX-3).

/** 0.5, 1, 1.25처럼 필요한 만큼만 소수점을 보여 준다 */
export function formatQuantity(quantity: number): string {
  return String(Math.round(quantity * 100) / 100);
}
