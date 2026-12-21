import Image from "next/image";
import { cn } from "@/lib/utils";
import { formatDaysLeft, getDaysLeft, getExpiryStatus } from "@/lib/expiry";
import { formatQuantity } from "./format";
import { getIngredientPhoto } from "./ingredient-photos";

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
 * 재료 카드: 사진, 이름, 수량·단위, 남은 날. 상자 없이 아래 구분선만 있는 한 줄이다 (DESIGN-1 시안).
 * 목록에서는 줄 사이 간격 없이 이어 붙인다.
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
  const photo = getIngredientPhoto(name);

  return (
    <div
      className={cn(
        "flex min-h-15 items-center gap-3 border-b border-line py-1.5 pr-1",
        className,
      )}
    >
      {/* 사진이 없는 재료도 자리는 비워 둬서 이름이 같은 줄에서 시작한다. 이름이 옆에 있어 읽기 프로그램에는 알리지 않는다 */}
      <div className="size-11 shrink-0">
        {photo && (
          <Image
            src={photo}
            alt=""
            width={44}
            height={44}
            // 이미 작게 줄여 둔 파일이라 서버에서 다시 줄이지 않는다
            unoptimized
            className="size-11 object-contain drop-shadow-photo"
          />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-semibold text-ink">{name}</p>
        <p className="mt-0.5 text-xs text-ink-sub tabular-nums">
          {formatQuantity(quantity)}
          {unit}
        </p>
      </div>

      {/* 기한 없음(소금, 물)은 남은 날 자리를 비운다 */}
      {!noExpiry && (
        <div className="flex shrink-0 items-baseline gap-1 text-[13px]">
          {expiresSource === "estimated" && daysLeft !== null && (
            <span className="text-[11px] font-semibold text-ink-muted">추정</span>
          )}
          <span
            className={cn(
              "tabular-nums",
              status === null && "font-semibold text-ink-muted",
              status === "fresh" && "font-semibold text-ink-sub",
              // 오늘까지는 임박이지만 지난 것과 같은 경고색으로 보여 준다
              status === "expiring" && (daysLeft === 0 ? "font-bold text-warn" : "font-bold text-ink"),
              status === "expired" && "font-bold text-warn",
            )}
          >
            {/* 임박은 굵기와 색으로만 보이니, 화면 읽기 프로그램에는 글로 알려 준다 */}
            {status === "expiring" && <span className="sr-only">임박, </span>}
            {formatDaysLeft(daysLeft)}
          </span>
        </div>
      )}
    </div>
  );
}
