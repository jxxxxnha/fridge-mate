"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import type { DictionaryAlias } from "@/components/ingredient/ingredient-search";
import { Button } from "@/components/ui/button";
import { getTodayKST } from "@/lib/expiry";
import { recognitionFlow } from "@/lib/registration-flow";
import { MAX_SAVE_ITEMS, type SaveResponse } from "@/lib/recognition-save";
import type { RecognizedItem } from "@/lib/recognition-transform";
import {
  blankDraft,
  firstBlockingIndex,
  fromRecognized,
  toSaveItems,
  type ReviewDraft,
  type ReviewIngredient,
} from "@/lib/review-draft";
import type { SourceType } from "@/lib/source-type";
import { ReviewItemRow } from "./review-item-row";
import { ReviewItemSheet } from "./review-item-sheet";

/** 목록 한 줄. 지운 품목은 저장 전까지 자리에 남겨 [되돌리기]를 보여 준다 */
type Entry = { draft: ReviewDraft; deleted: boolean };

/** 열린 시트. 이미 있는 품목이면 그 key, [재료 추가]면 새 빈 품목 */
type OpenSheet =
  | { kind: "edit"; key: string; showIssues: boolean }
  | { kind: "add"; draft: ReviewDraft }
  | null;

type SaveError = { message: string; needsLogin?: boolean };

const SAVE_ERROR_MESSAGES: Record<Extract<SaveResponse, { ok: false }>["reason"], string> = {
  not_logged_in: "로그인 필요",
  not_found: "기록 없음",
  bad_request: "저장 실패",
  error: "저장 실패",
};

// 확인 화면 본체 (ADD-5). 품목 목록을 들고, 편집·삭제·추가·저장을 한다.
// 고친 내용은 이 화면 안에서만 들고 있다. 새로고침하면 서버가 AI 원본에서 다시 만든 목록으로 돌아간다.
export function ReviewForm({
  recognitionId,
  sourceType,
  storeName,
  purchasedAt,
  defaultPurchasedAt,
  items,
  nonFoodCount,
  ingredients,
  aliases,
}: {
  recognitionId: number;
  sourceType: SourceType;
  storeName: string | null;
  purchasedAt: string | null;
  /** 새로 추가한 재료의 산 날. 영수증 구매일, 없으면 인식 기록을 만든 날 */
  defaultPurchasedAt: string;
  items: RecognizedItem[];
  nonFoodCount: number;
  ingredients: ReviewIngredient[];
  aliases: DictionaryAlias[];
}) {
  const router = useRouter();
  const [entries, setEntries] = useState<Entry[]>(() =>
    fromRecognized(items).map((draft) => ({ draft, deleted: false })),
  );
  const [sheet, setSheet] = useState<OpenSheet>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<SaveError | null>(null);
  const nextSeq = useRef(1);

  // 영수증이면 가게 이름과 구매일. 사진에는 없다
  const receiptMeta = sourceType === "receipt" ? [storeName, purchasedAt].filter(Boolean) : [];
  // 저장 서버는 한 번에 100개까지 받는다 (MAX_SAVE_ITEMS). 지운 품목은 세지 않는다
  const liveCount = entries.filter((entry) => !entry.deleted).length;
  const sheetDraft =
    sheet?.kind === "edit" ? (entries.find((e) => e.draft.key === sheet.key)?.draft ?? null) : (sheet?.draft ?? null);

  function updateEntry(key: string, change: (entry: Entry) => Entry) {
    setEntries((prev) => prev.map((entry) => (entry.draft.key === key ? change(entry) : entry)));
  }

  function handleDone(draft: ReviewDraft) {
    if (sheet?.kind === "add") setEntries((prev) => [...prev, { draft, deleted: false }]);
    else updateEntry(draft.key, (entry) => ({ ...entry, draft }));
    setSaveError(null);
    setSheet(null);
  }

  function handleDelete() {
    if (sheet?.kind === "edit") updateEntry(sheet.key, (entry) => ({ ...entry, deleted: true }));
    setSheet(null);
  }

  async function handleSave() {
    const live = entries.filter((entry) => !entry.deleted).map((entry) => entry.draft);
    if (live.length === 0) {
      setSaveError({ message: "저장할 재료 없음" });
      return;
    }
    if (live.length > MAX_SAVE_ITEMS) {
      setSaveError({ message: `${MAX_SAVE_ITEMS}개까지 저장` });
      return;
    }
    // 미등록·수량 빈 품목 등이 있으면 저장을 막고 그 품목으로 이동해서 알려 준다 (결정 로그 L1-10).
    // 검사 기준은 저장 서버와 같다 (reviewIssues). 저장할 때와 같은 "오늘"로 본다
    const today = getTodayKST();
    const blocking = firstBlockingIndex(live, today);
    if (blocking !== -1) {
      const key = live[blocking].key;
      document.getElementById(`review-${key}`)?.scrollIntoView({ block: "center" });
      setSheet({ kind: "edit", key, showIssues: true });
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      const response = await fetch("/api/recognitions/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recognition_id: recognitionId,
          items: toSaveItems(live, today),
          ...recognitionFlow(recognitionId),
        }),
      });
      const result = (await response.json()) as SaveResponse;
      if (result.ok) {
        // 이미 저장돼 있던 경우(두 번 누름, 다시 보냄)도 저장된 것이라 똑같이 냉장고로 간다.
        // 기록을 바꿔서 뒤로 가기로 확인 화면에 다시 오지 않게 한다.
        // ?added=1: 냉장고 안이 방금 넣은 재료가 있는 장을 펴서 튀어나오게 한다 (fridge/page.tsx)
        router.replace("/fridge?added=1");
        return;
      }
      setSaveError({ message: SAVE_ERROR_MESSAGES[result.reason], needsLogin: result.reason === "not_logged_in" });
    } catch (error) {
      console.error("확인 화면: 저장 요청 실패", error);
      setSaveError({ message: "저장 실패" });
    }
    // 실패하면 고친 값은 그대로 두고 다시 누를 수 있게 한다
    setSaving(false);
  }

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex flex-1 flex-col gap-3 pb-6">
        {receiptMeta.length > 0 && (
          <p className="px-4 text-sm text-muted-foreground tabular-nums">{receiptMeta.join(" · ")}</p>
        )}

        {/* 저장 중에는 목록을 잠근다. 기다리는 사이 고친 값은 저장되지 않기 때문이다 */}
        <fieldset disabled={saving} className="min-w-0">
          {/* 카드로 감싸지 않고 구분선 있는 목록으로 둔다 (DESIGN.md 3장) */}
          <ul className="divide-y divide-border border-y border-border">
            {entries.map(({ draft, deleted }) =>
              deleted ? (
                <li key={draft.key} className="flex min-h-14 items-center justify-between gap-3 px-4">
                  <p className="min-w-0 truncate text-muted-foreground">
                    {draft.name ?? draft.raw_name} 삭제됨
                  </p>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => updateEntry(draft.key, (entry) => ({ ...entry, deleted: false }))}
                    className="h-11 shrink-0 px-3 text-base"
                  >
                    되돌리기
                  </Button>
                </li>
              ) : (
                <ReviewItemRow
                  key={draft.key}
                  draft={draft}
                  onSelect={() => setSheet({ kind: "edit", key: draft.key, showIssues: false })}
                />
              ),
            )}
          </ul>

          <div className="px-4 pt-3">
            <Button
              type="button"
              variant="outline"
              // 100개가 차면 더 넣지 못한다. 저장 서버가 그보다 많으면 거절한다
              disabled={liveCount >= MAX_SAVE_ITEMS}
              onClick={() =>
                setSheet({ kind: "add", draft: blankDraft(nextSeq.current++, defaultPurchasedAt) })
              }
              className="h-11 gap-2 px-4 text-base"
            >
              <Plus className="size-5" aria-hidden />
              재료 추가
            </Button>
          </div>
        </fieldset>

        {nonFoodCount > 0 && (
          <p className="px-4 text-sm text-muted-foreground">음식이 아닌 품목 {nonFoodCount}개 제외됨</p>
        )}
      </div>

      {/* 주 버튼은 하나, 하단 고정. 홈 바에 가리지 않게 여백은 화면 틀(no-tabs layout)이 둔다 */}
      <div className="sticky bottom-0 flex flex-col gap-2 border-t border-border bg-background px-4 py-3">
        {saveError && (
          <div className="flex items-center justify-between gap-3">
            <p role="alert" className="text-destructive">
              {saveError.message}
            </p>
            {saveError.needsLogin && (
              <Link
                href={`/login?next=${encodeURIComponent(`/add/review/${recognitionId}`)}`}
                className="flex h-11 shrink-0 items-center rounded-lg border border-border px-4 text-base active:bg-muted"
              >
                로그인
              </Link>
            )}
          </div>
        )}
        <Button type="button" onClick={handleSave} disabled={saving} className="h-12 text-base">
          {saving ? "저장 중" : "저장"}
        </Button>
      </div>

      <ReviewItemSheet
        key={sheet?.kind === "add" ? sheet.draft.key : (sheet?.key ?? "closed")}
        draft={sheetDraft}
        isNew={sheet?.kind === "add"}
        showIssues={sheet?.kind === "edit" && sheet.showIssues}
        ingredients={ingredients}
        aliases={aliases}
        onDone={handleDone}
        onDelete={handleDelete}
        onClose={() => setSheet(null)}
      />
    </div>
  );
}
