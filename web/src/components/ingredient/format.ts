/** 남은 날 → "D-3" / "오늘까지" / "2일 지남" / "소비기한 모름" */
export function formatDaysLeft(daysLeft: number | null): string {
  if (daysLeft === null) return "소비기한 모름";
  if (daysLeft === 0) return "오늘까지";
  if (daysLeft < 0) return `${-daysLeft}일 지남`;
  return `D-${daysLeft}`;
}

/** 0.5, 1, 1.25처럼 필요한 만큼만 소수점을 보여 준다 */
export function formatQuantity(quantity: number): string {
  return String(Math.round(quantity * 100) / 100);
}
