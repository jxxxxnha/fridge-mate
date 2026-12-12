"use client";

import { useState } from "react";
import type { RecognizedItem } from "@/lib/recognition-transform";
import { fromRecognized } from "@/lib/review-draft";
import type { SourceType } from "@/lib/source-type";
import { ReviewItemRow } from "./review-item-row";

// 확인 화면 본체 (ADD-5). 품목 목록을 들고 보여 준다.
// 고친 내용은 이 화면 안에서만 들고 있다. 새로고침하면 서버가 AI 원본에서 다시 만든 목록으로 돌아간다.
// 편집 시트, 삭제·추가, 저장은 다음 PR에서 붙인다.
export function ReviewForm({
  sourceType,
  storeName,
  purchasedAt,
  items,
  nonFoodCount,
}: {
  sourceType: SourceType;
  storeName: string | null;
  purchasedAt: string | null;
  items: RecognizedItem[];
  nonFoodCount: number;
}) {
  const [drafts] = useState(() => fromRecognized(items));
  // 영수증이면 가게 이름과 구매일. 사진에는 없다
  const receiptMeta = sourceType === "receipt" ? [storeName, purchasedAt].filter(Boolean) : [];

  return (
    <div className="flex flex-col gap-3 pb-8">
      {receiptMeta.length > 0 && (
        <p className="px-4 text-sm text-muted-foreground tabular-nums">{receiptMeta.join(" · ")}</p>
      )}

      {/* 카드로 감싸지 않고 구분선 있는 목록으로 둔다 (DESIGN.md 3장) */}
      <ul className="divide-y divide-border border-y border-border">
        {drafts.map((draft) => (
          <ReviewItemRow key={draft.key} draft={draft} />
        ))}
      </ul>

      {nonFoodCount > 0 && (
        <p className="px-4 text-sm text-muted-foreground">음식이 아닌 품목 {nonFoodCount}개 제외됨</p>
      )}
    </div>
  );
}
