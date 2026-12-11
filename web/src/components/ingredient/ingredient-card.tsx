import { cn } from "@/lib/utils";
import { getDaysLeft, getExpiryStatus } from "@/lib/expiry";
import { formatDaysLeft, formatQuantity } from "./format";

export type IngredientCardProps = {
  name: string;
  quantity: number;
  unit: string;
  /** 소비기한 YYYY-MM-DD. 모르면 null */
  expiresAt: string | null;
  /** 소비기한 출처 (6-3): package / estimated / user. "추정"(estimated)이면 표시가 붙는다 */
  expiresSource: string | null;
  /**
   * 기한 없음(소금, 물처럼 상하지 않는 재료). true면 남은 날 자리를 비운다.
   * 소비기한이 비어 있어도 이 값이 false면 "소비기한 모름"으로 보여 준다.
   */
  noExpiry?: boolean;
  /** 오늘 날짜. 확인용으로만 넘기고 평소에는 비워 둔다 (한국 기준 오늘) */
  today?: string;
  className?: string;
};

/**
 * 재료 카드: 이름, 수량·단위, 남은 날.
 * 데이터는 props로만 받는다. 이 부품 안에서 DB를 부르지 않는다.
 * 누르면 상세로 가는 동작은 쓰는 쪽에서 <Link>로 감싼다.
 */
export function IngredientCard({
  name,
  quantity,
  unit,
  expiresAt,
  expiresSource,
  noExpiry = false,
  today,
  className,
}: IngredientCardProps) {
  const daysLeft = getDaysLeft(expiresAt, today);
  const status = getExpiryStatus(expiresAt, today);

  return (
    <div
      className={cn(
        "flex items-center justify-between gap-4 rounded-lg border border-border p-4",
        className,
      )}
    >
      <div className="min-w-0">
        <p className="truncate font-medium">{name}</p>
        <p className="text-sm text-muted-foreground tabular-nums">
          {formatQuantity(quantity)}
          {unit}
        </p>
      </div>

      {/* 기한 없음(소금, 물)은 남은 날 자리를 비운다 */}
      {!noExpiry && (
        <div className="flex shrink-0 items-baseline gap-1.5">
          {expiresSource === "estimated" && daysLeft !== null && (
            <span className="text-xs text-muted-foreground">추정</span>
          )}
          <span
            className={cn(
              "tabular-nums",
              status === "expired" && "font-semibold text-destructive",
              status === "expiring" && "font-bold text-foreground",
              (status === "fresh" || status === null) && "text-muted-foreground",
            )}
          >
            {/* 임박은 굵은 글자로만 보이니, 화면 읽기 프로그램에는 글로 알려 준다 */}
            {status === "expiring" && <span className="sr-only">임박, </span>}
            {formatDaysLeft(daysLeft)}
          </span>
        </div>
      )}
    </div>
  );
}
