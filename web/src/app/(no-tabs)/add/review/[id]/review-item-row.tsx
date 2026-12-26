import { CircleAlert } from "lucide-react";
import {
  formatReviewQuantity,
  highlightOf,
  reviewIssues,
  STORAGE_TYPE_LABELS,
  type ReviewDraft,
} from "@/lib/review-draft";
import { cn } from "@/lib/utils";

// 확인 화면의 품목 한 줄 (ADD-5).
// 이름 아래에 원문(raw_name)을 작게 보여 줘서 AI가 맞게 읽었는지 바로 비교하게 한다.
// "확인 필요"와 "사전에 없는 재료"는 배경과 아이콘 + 글자로 구분한다. 색만으로 상태를 전하지 않는다 (DESIGN.md 5장).
// 경고색 토큰이 없어서 새 색을 만들지 않고 bg-muted를 쓴다.
// 줄 전체가 버튼이다. 누르면 편집 시트가 열린다.
export function ReviewItemRow({ draft, onSelect }: { draft: ReviewDraft; onSelect: () => void }) {
  const highlight = highlightOf(draft);
  const issues = reviewIssues(draft);
  // 사전에 없는 재료면 이름 자리에 원문을 보여 준다
  const title = draft.name ?? draft.raw_name ?? "";
  // 원문이 표준 이름과 같으면("달걀" / "달걀") 지워도 잃는 정보가 없어서 숨긴다 (DESIGN.md 1장)
  const showRawName =
    draft.name !== null && draft.raw_name !== null && draft.raw_name.trim() !== draft.name;

  const amount =
    draft.quantity === null ? "수량 확인 필요" : `${formatReviewQuantity(draft.quantity)}${draft.unit ?? ""}`;
  const storage = draft.storage_type ? STORAGE_TYPE_LABELS[draft.storage_type] : null;
  // 수량 줄이 이미 "수량 확인 필요"면 "확인 필요"를 한 번 더 쓰지 않는다
  const highlightLabel =
    highlight === "unmatched" ? "사전에 없는 재료" : highlight && !issues.noQuantity ? "확인 필요" : null;

  return (
    <li id={`review-${draft.key}`}>
      <button
        type="button"
        onClick={onSelect}
        // 누르는 곳은 44px 이상, 누르면 바로 반응이 보이게 (DESIGN.md 5장)
        className={cn(
          "flex min-h-14 w-full items-start justify-between gap-4 px-4 py-3 text-left active:bg-accent",
          highlight && "bg-muted",
        )}
      >
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 font-medium">
          {highlight && <CircleAlert className="size-4 shrink-0" aria-hidden />}
          <span className="truncate">{title}</span>
        </p>
        {showRawName && <p className="truncate text-sm text-muted-foreground">{draft.raw_name}</p>}
        <p className={cn("text-sm tabular-nums", issues.noQuantity && "font-medium")}>
          {[amount, storage].filter(Boolean).join(" · ")}
        </p>
        {highlightLabel && <p className="text-sm font-medium">{highlightLabel}</p>}
      </div>

      <div className="flex shrink-0 items-baseline gap-1.5 text-sm tabular-nums">
        {draft.expires_source === "estimated" && draft.expires_at && (
          <span className="text-xs text-muted-foreground">추정</span>
        )}
        <span>{draft.expires_at ?? "소비기한 미등록"}</span>
      </div>
      </button>
    </li>
  );
}
