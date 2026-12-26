import Image from "next/image";
import { getIngredientPhoto } from "@/components/ingredient/ingredient-photos";
import {
  formatReviewDate,
  formatReviewQuantity,
  reviewReason,
  STORAGE_TYPE_LABELS,
  type ReviewDraft,
} from "@/lib/review-draft";
import { cn } from "@/lib/utils";

// 확인 화면의 품목 한 줄 (ADD-5, 시안 07-2). 재료 사진, 이름, 원문, 아래 글자, 오른쪽에 수량이나 버튼.
// "확인 필요" 묶음의 줄은 무엇을 봐야 하는지(reviewReason)와 [확인] 또는 [재료 고르기]를 보여 준다. 색만으로 전하지 않는다 (DESIGN.md 5장).
// 이름 아래에 원문(raw_name)을 작게 보여 줘서 AI가 맞게 읽었는지 바로 비교하게 한다. 시안에는 없지만 잘못 읽은 것을 알아볼 단서라 남긴다.
// 줄 전체가 버튼이다. 누르면 편집 시트가 열린다. 오른쪽의 버튼 모양은 누르는 곳을 알려 주는 그림이다.
export function ReviewItemRow({ draft, onSelect }: { draft: ReviewDraft; onSelect: () => void }) {
  const reason = reviewReason(draft);
  // 사전에 없는 재료면 이름 자리에 원문을 보여 준다
  const title = draft.name ?? draft.raw_name ?? "";
  // 원문이 표준 이름과 같으면("달걀" / "달걀") 지워도 잃는 정보가 없어서 숨긴다 (DESIGN.md 1장)
  const showRawName =
    draft.name !== null && draft.raw_name !== null && draft.raw_name.trim() !== draft.name;

  return (
    <li id={`review-${draft.key}`} tabIndex={-1} className="border-b border-line outline-none">
      <button
        type="button"
        onClick={onSelect}
        // 누를 때의 바탕이 화면 끝까지 닿게 양옆으로 20px씩 넓힌다
        className="-mx-5 flex min-h-16 w-[calc(100%+2.5rem)] items-center gap-3 px-5 py-2 text-left active:bg-ink/5"
      >
        <ItemPhoto name={draft.name} />
        {/* 긴 이름도 자르지 않고 줄을 넘긴다 */}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 break-keep wrap-anywhere">
          <span className="text-[15px] font-semibold">{title}</span>
          {showRawName && <span className="text-xs text-ink-sub">{draft.raw_name}</span>}
          <span className={cn("text-xs tabular-nums", reason ? "font-medium text-warn" : "text-ink-sub")}>
            {reason ?? readyLine(draft)}
          </span>
        </span>
        {reason ? (
          <span
            className={cn(
              "flex h-8 shrink-0 items-center rounded-sm border border-ink px-3 text-[13px] font-semibold",
              draft.ingredient_id === null ? "bg-ink text-background" : "bg-background",
            )}
          >
            {draft.ingredient_id === null ? "재료 고르기" : "확인"}
          </span>
        ) : (
          draft.quantity !== null && (
            <span className="shrink-0 text-sm font-semibold tabular-nums">
              {formatReviewQuantity(draft.quantity)}
              {draft.unit}
            </span>
          )
        )}
      </button>
    </li>
  );
}

// 재료 사진 44px. 사전에 없는 재료는 점선 원에 물음표, 사진이 없는 재료는 자리만 비운다 (재료 카드와 같다)
function ItemPhoto({ name }: { name: string | null }) {
  if (name === null) {
    return (
      <span
        aria-hidden
        className="flex size-11 shrink-0 items-center justify-center rounded-full border-[1.5px] border-dashed border-line-strong text-base text-ink-sub"
      >
        ?
      </span>
    );
  }
  const photo = getIngredientPhoto(name);
  return (
    <span className="size-11 shrink-0">
      {photo && (
        <Image
          src={photo}
          alt=""
          width={44}
          height={44}
          unoptimized
          className="size-11 object-contain drop-shadow-photo"
        />
      )}
    </span>
  );
}

// "냉장 · 12월 18일까지 추정". 포장지에서 읽었거나 직접 넣은 날짜에는 "추정"이 없다
function readyLine(draft: ReviewDraft): string {
  const expiry =
    draft.expires_at === null
      ? "소비기한 미등록"
      : `${formatReviewDate(draft.expires_at)}까지${draft.expires_source === "estimated" ? " 추정" : ""}`;
  return [draft.storage_type && STORAGE_TYPE_LABELS[draft.storage_type], expiry].filter(Boolean).join(" · ");
}
