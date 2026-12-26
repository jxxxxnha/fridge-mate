import { cn } from "@/lib/utils";
import { formatDaysLeft, getDaysLeft, getExpiryStatus } from "@/lib/expiry";

/**
 * 남은 날 표시: "추정 2일 남음", "오늘까지", "1일 지남", "소비기한 미등록".
 * 재료 카드와 재료 상세가 같이 쓴다. 기한 없음(소금, 물)은 쓰는 쪽에서 그리지 않는다.
 */
export function DaysLeft({
  expiresAt,
  expiresSource,
  today,
  badge = false,
}: {
  /** 소비기한 YYYY-MM-DD. 모르면 null */
  expiresAt: string | null;
  /** 소비기한 출처 (6-3). "추정"(estimated)이면 표시가 붙는다 */
  expiresSource: string | null;
  today?: string;
  /** true면 지남과 오늘까지에 옅은 바탕을 깐다 (재료 상세) */
  badge?: boolean;
}) {
  const daysLeft = getDaysLeft(expiresAt, today);
  const status = getExpiryStatus(expiresAt, today);
  // 오늘까지는 임박이지만 지난 것과 같은 경고색으로 보여 준다
  const warn = daysLeft !== null && daysLeft <= 0;

  return (
    <div
      className={cn(
        "flex shrink-0 items-baseline gap-1 text-[13px]",
        badge && warn && "rounded-sm bg-warn-tint px-2.5 py-1",
      )}
    >
      {expiresSource === "estimated" && daysLeft !== null && (
        <span className="text-[11px] font-semibold text-ink-sub">추정</span>
      )}
      <span
        className={cn(
          "tabular-nums",
          warn ? "font-bold text-warn" : status === "expiring" ? "font-bold text-ink" : "font-semibold text-ink-sub",
        )}
      >
        {/* 임박은 굵기와 색으로만 보이니, 화면 읽기 프로그램에는 글로 알려 준다 */}
        {status === "expiring" && <span className="sr-only">임박, </span>}
        {formatDaysLeft(daysLeft)}
      </span>
    </div>
  );
}
