"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, RotateCw } from "lucide-react";
import type { DictionaryAlias } from "@/components/ingredient/ingredient-search";
import { FlowScreen } from "@/components/flow-screen";
import { Button, buttonVariants } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerTitle } from "@/components/ui/drawer";
import { afterRegisterPath } from "@/lib/after-register";
import type { ExistingMatch, MergeChoice } from "@/lib/batch-merge";
import { withAdded } from "@/lib/custom-ingredient";
import { getTodayKST } from "@/lib/expiry";
import { consentPath } from "@/lib/image-consent";
import { requestAnalyze } from "@/lib/recognition-analyze";
import { linkRecognition, recognitionFlow } from "@/lib/registration-flow";
import { MAX_SAVE_ITEMS, type SaveResponse } from "@/lib/recognition-save";
import type { RecognizedItem } from "@/lib/recognition-transform";
import {
  blankDraft,
  firstBlockingIndex,
  formatReviewDate,
  fromRecognized,
  REVIEW_TITLE,
  reviewReason,
  toSaveItems,
  type ReviewDraft,
  type ReviewIngredient,
} from "@/lib/review-draft";
import { RETAKE_LABELS, SOURCE_TYPE_LABELS, type SourceType } from "@/lib/source-type";
import { cn } from "@/lib/utils";
import { ANALYZE_FAIL_TITLES, RETRYABLE } from "../../photo/analyze-failed-view";
import { ExistingDialog } from "./existing-dialog";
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

/** "이미 있는 재료" 창으로 물을 것. drafts는 저장 요청에 보낸 재료 그대로이고, 고른 뒤 같은 재료를 다시 보낸다 */
type Asking = { seq: number; drafts: ReviewDraft[]; matches: ExistingMatch[] };

/** 저장 서버가 한 번에 받는 개수를 넘을 때. 저장할 때와 지운 재료를 되돌릴 때 같이 쓴다 */
const LIMIT_MESSAGE = `${MAX_SAVE_ITEMS}개까지 저장 가능`;

const SAVE_ERROR_MESSAGES: Record<Extract<SaveResponse, { ok: false }>["reason"], string> = {
  not_logged_in: "로그인 필요",
  not_found: "기록 없음",
  bad_request: "저장 실패",
  error: "저장 실패",
};

// 확인 화면 본체 (ADD-5, 시안 07-2). 품목 목록을 들고, 편집·삭제·추가·저장을 한다.
// 위에는 확인이 필요한 품목을, 아래에는 바로 넣을 품목을 모은다. 고치면 아래 묶음으로 옮겨 간다.
// 고친 내용은 이 화면 안에서만 들고 있다. 새로고침하면 서버가 AI 원본에서 다시 만든 목록으로 돌아간다.
export function ReviewForm({
  recognitionId,
  sourceType,
  storeName,
  purchasedAt,
  defaultPurchasedAt,
  items,
  fallback,
  photoPath,
  nonFoodNames,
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
  /** LLM이 실패해서 규칙으로 만든 예비 결과. 빠진 재료가 있을 수 있어 안내와 [다시 시도]를 보여 준다 (#282) */
  fallback: boolean;
  /** 예비 결과를 다시 분석할 사진. 없으면 [다시 시도]를 보여 주지 않는다 */
  photoPath: string | null;
  /** "음식 아님"으로 뺀 품목의 원문 */
  nonFoodNames: readonly string[];
  ingredients: ReviewIngredient[];
  aliases: DictionaryAlias[];
}) {
  const router = useRouter();
  const [entries, setEntries] = useState<Entry[]>(() =>
    fromRecognized(items).map((draft) => ({ draft, deleted: false })),
  );
  const [sheet, setSheet] = useState<OpenSheet>(null);
  // 이 화면에서 추가한 재료 (#303)
  const [added, setAdded] = useState<ReviewIngredient[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<SaveError | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<(SaveError & { canRetry?: boolean }) | null>(null);
  // 고친 내용이 사라지는 것을 먼저 알릴 동작
  const [asking, setAsking] = useState<"retake" | "retry">("retake");
  const [askOpen, setAskOpen] = useState(false);
  const [existing, setExisting] = useState<Asking | null>(null);
  // 저장하거나 다시 분석하는 동안에는 고치지 못하게 잠근다. 기다리는 사이 고친 값은 남지 않기 때문이다.
  // "이미 있는 재료" 창이 떠 있는 동안도 잠근다. 고른 뒤 물은 때와 같은 재료를 다시 보내야 해서다
  const locked = saving || retrying || existing !== null;
  // 화면을 떠날 때마다 1씩 늘린다. 떠나기 전에 시작한 다시 분석의 결과로 화면을 옮기지 않는다
  const visitRef = useRef(0);
  const nextSeq = useRef(1);
  // [다시 찍기]나 [다시 시도]를 누를 때 고친 것이 있는지 비교한다
  const [initialEntries] = useState(() => JSON.stringify(entries));

  // 다른 화면으로 가도 Next.js가 이 화면을 숨겨 두고 상태를 남긴다 (photo-uploader.tsx와 같다)
  useLayoutEffect(() => {
    return () => {
      visitRef.current += 1;
      setRetrying(false);
    };
  }, []);

  // 무엇을 읽은 결과인지: 영수증이면 가게 이름(못 읽었으면 "영수증")과 구매일, 주문내역이면 쇼핑앱 이름과 주문한 날, 사진이면 "식재료 사진"
  const source = (sourceType !== "photo" && storeName) || SOURCE_TYPE_LABELS[sourceType];
  // 고치거나 지우면 개수와 묶음이 바로 바뀐다. 지운 품목은 있던 묶음에 자리를 남긴다
  const checkEntries = entries.filter((entry) => reviewReason(entry.draft) !== null);
  const readyEntries = entries.filter((entry) => reviewReason(entry.draft) === null);
  const checkCount = checkEntries.filter((entry) => !entry.deleted).length;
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
    focusEntry(draft.key);
  }

  function handleDelete() {
    if (sheet?.kind === "edit") {
      updateEntry(sheet.key, (entry) => ({ ...entry, deleted: true }));
      focusEntry(sheet.key);
    }
    setSheet(null);
  }

  // 고친 것이 없으면 바로 사진 고르기로 간다. 있으면 사라지는 것을 먼저 알린다 (디자인 담당 결정 2026-12-26)
  function handleRetake() {
    if (JSON.stringify(entries) === initialEntries) retake();
    else ask("retake");
  }

  function handleRetry() {
    if (JSON.stringify(entries) === initialEntries) void retry();
    else ask("retry");
  }

  function ask(action: "retake" | "retry") {
    setAsking(action);
    setAskOpen(true);
  }

  // 같은 사진으로 다시 분석한다. 오늘 인식 횟수를 하나 더 쓴다.
  // 성공하면 새 인식 기록의 확인 화면으로 바꾸고, 실패하면 지금 목록을 그대로 둔다.
  // LLM이 또 실패해 다시 예비 결과가 온 것도 실패다. 같은 목록으로 바꾸면 고친 내용만 사라진다
  async function retry() {
    if (photoPath === null || locked) return;
    const visit = visitRef.current;
    const { flow_id: flowId } = recognitionFlow(recognitionId);
    setAskOpen(false);
    setRetrying(true);
    setRetryError(null);
    const requestedAt = performance.now();
    const result = await requestAnalyze(photoPath, sourceType, undefined, flowId);
    if (visit !== visitRef.current) return;

    if (result.ok && !result.fallback) {
      const nextId = result.recognition_id;
      // 다른 등록이 진행 중이면 그 등록을 이 기록에 잇지 않는다
      if (flowId !== null) linkRecognition(sourceType, nextId, performance.now() - requestedAt);
      router.replace(`/add/review/${nextId}`);
      return;
    }
    const reason = result.ok ? "error" : result.reason;
    if (reason === "consent_required") {
      router.replace(consentPath(`/add/review/${recognitionId}`));
      return;
    }
    setRetrying(false);
    setRetryError(
      reason === "not_logged_in"
        ? { message: SAVE_ERROR_MESSAGES.not_logged_in, needsLogin: true }
        : { message: ANALYZE_FAIL_TITLES[reason], canRetry: RETRYABLE.has(reason) },
    );
  }

  // 확인 화면 기록을 사진 화면으로 바꾼다. 거기서 뒤로 가면 등록 방식 화면이 나온다.
  // 저장하지 않은 인식 기록은 그대로 남고, 새 사진을 고르면 새 등록으로 센다 (LOG-3)
  function retake() {
    router.replace(`/add/photo?source_type=${sourceType}`);
  }

  async function handleSave() {
    const live = entries.filter((entry) => !entry.deleted).map((entry) => entry.draft);
    if (live.length === 0) {
      setSaveError({ message: "넣을 재료 없음" });
      return;
    }
    if (live.length > MAX_SAVE_ITEMS) {
      setSaveError({ message: LIMIT_MESSAGE });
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

    await save(live, today, null);
  }

  // 저장 요청. choices가 없으면 서버가 냉장고에 더할 수 있는 묶음을 찾아 needs_choice로 먼저 묻고,
  // "이미 있는 재료" 창에서 고른 것(choices)을 붙여 같은 재료를 다시 보낸다 (lib/batch-merge.ts)
  async function save(live: ReviewDraft[], today: string, choices: MergeChoice[] | null) {
    setSaving(true);
    setSaveError(null);
    try {
      const response = await fetch("/api/recognitions/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recognition_id: recognitionId,
          items: toSaveItems(live, today),
          choices,
          ...recognitionFlow(recognitionId),
        }),
      });
      const result = (await response.json()) as SaveResponse;
      if (result.ok && result.status === "needs_choice") {
        // 고른 사이 냉장고가 바뀌었으면(다른 기기에서 다 먹음 등) 서버가 다시 묻는다. 창을 처음부터 다시 띄운다
        setExisting((prev) => ({ seq: (prev?.seq ?? 0) + 1, drafts: live, matches: result.matches }));
        setSaving(false);
        return;
      }
      if (result.ok) {
        // 이미 저장돼 있던 경우(두 번 누름, 다시 보냄)도 저장된 것이라 똑같이 냉장고로 간다.
        // 기록을 바꿔서 뒤로 가기로 확인 화면에 다시 오지 않게 한다.
        // 넣은 재료가 모두 실온이면 실온 칸으로 간다
        router.replace(afterRegisterPath(live.map((draft) => draft.storage_type)));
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

  const rows = (list: readonly Entry[]) =>
    list.map(({ draft, deleted }) =>
      deleted ? (
        <DeletedRow
          key={draft.key}
          draft={draft}
          onRestore={() => {
            // 지운 사이 다른 재료를 넣어 100개가 찼으면 되돌리지 않는다. 되돌리면 저장이 막힌다
            if (liveCount >= MAX_SAVE_ITEMS) {
              setSaveError({ message: LIMIT_MESSAGE });
              return;
            }
            updateEntry(draft.key, (entry) => ({ ...entry, deleted: false }));
            setSaveError(null);
            focusEntry(draft.key);
          }}
        />
      ) : (
        <ReviewItemRow
          key={draft.key}
          draft={draft}
          onSelect={() => setSheet({ kind: "edit", key: draft.key, showIssues: false })}
        />
      ),
    );

  return (
    // 아래 고정 바가 홈 바 자리를 직접 비운다
    <FlowScreen
      title={REVIEW_TITLE}
      fallback="/add"
      className="pb-0"
      action={
        <button
          type="button"
          onClick={handleRetake}
          disabled={locked}
          className="flex h-11 shrink-0 items-center rounded-sm px-2 text-sm font-semibold text-ink-sub active:bg-ink/5 disabled:opacity-50"
        >
          {RETAKE_LABELS[sourceType]}
        </button>
      }
    >
      <div className="flex-1 px-5 pt-1 pb-8">
        <p className="text-[13px] text-ink-sub break-keep wrap-anywhere">
          {source}
          {/* 가게 이름이 길어 줄이 넘어가도 날짜는 갈라지지 않는다 */}
          {purchasedAt && <span className="tabular-nums whitespace-nowrap"> · {formatReviewDate(purchasedAt)}</span>}
        </p>
        <h2 className="mt-1 text-[22px] font-extrabold tabular-nums">음식 {items.length}개 찾음</h2>
        {fallback && (
          <div className="mt-1 flex min-h-11 items-center justify-between gap-3">
            <div className="text-sm text-warn break-keep">
              {/* 다시 시도가 실패해도 목록은 여전히 예비 결과라 안내를 남긴다 */}
              {retryError && <p role="alert">{retryError.message}</p>}
              <p role="status">{retrying ? "영수증 다시 읽는 중" : "빠진 재료가 있을 수 있음"}</p>
            </div>
            {retryError?.needsLogin ? (
              <Link
                href={`/login?next=${encodeURIComponent(`/add/review/${recognitionId}`)}`}
                className={cn(buttonVariants({ variant: "sub", size: "cta" }), "h-11 shrink-0")}
              >
                로그인
              </Link>
            ) : (
              // 오늘 횟수를 다 쓴 것처럼 다시 해도 안 되는 실패면 버튼을 뺀다 (인식 실패 화면과 같다)
              photoPath !== null &&
              retryError?.canRetry !== false && (
                <Button
                  type="button"
                  variant="sub"
                  size="cta"
                  onClick={handleRetry}
                  disabled={locked}
                  className="h-11 shrink-0"
                >
                  <RotateCw aria-hidden className={cn("size-4.5", retrying && "motion-safe:animate-spin")} />
                  다시 시도
                </Button>
              )
            )}
          </div>
        )}
        {/* 예비 결과는 모두 확인 필요라 "만 고치면 끝"이 맞지 않는다 */}
        {checkCount > 0 && !fallback && (
          <p className="mt-1 text-sm text-ink-sub tabular-nums">확인 필요 {checkCount}개만 고치면 끝</p>
        )}

        <fieldset disabled={locked} className="min-w-0">
          {checkEntries.length > 0 && (
            <Group title="확인 필요" count={checkCount} tone="warn">
              {rows(checkEntries)}
            </Group>
          )}
          {readyEntries.length > 0 && (
            <Group title="바로 넣을 재료" count={liveCount - checkCount} tone="main">
              {rows(readyEntries)}
            </Group>
          )}

          <button
            type="button"
            // 100개가 차면 더 넣지 못한다. 저장 서버가 그보다 많으면 거절한다
            disabled={liveCount >= MAX_SAVE_ITEMS}
            onClick={() => setSheet({ kind: "add", draft: blankDraft(nextSeq.current++, defaultPurchasedAt) })}
            className="-mx-5 flex h-12 w-[calc(100%+2.5rem)] items-center gap-1.5 px-5 text-sm font-semibold text-ink-sub active:bg-ink/5 disabled:opacity-50"
          >
            <Plus aria-hidden className="size-4.5" />
            재료 추가
          </button>
        </fieldset>

        {nonFoodNames.length > 0 && (
          <p className="mt-3 text-xs text-ink-sub break-keep wrap-anywhere">
            저장 안 함 {nonFoodNames.length} · {nonFoodNames.join(", ")} (음식 아님)
          </p>
        )}
      </div>

      {/* 주 버튼은 하나, 하단 고정 */}
      <div className="sticky bottom-0 flex flex-col gap-2 border-t border-line-strong bg-background px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)]">
        {saveError && (
          <div className="flex items-center justify-between gap-3">
            <p role="alert" className="text-warn">
              {saveError.message}
            </p>
            {saveError.needsLogin && (
              <Link
                href={`/login?next=${encodeURIComponent(`/add/review/${recognitionId}`)}`}
                className={cn(buttonVariants({ variant: "sub", size: "cta" }), "h-11 shrink-0")}
              >
                로그인
              </Link>
            )}
          </div>
        )}
        <Button type="button" variant="main" size="cta" onClick={handleSave} disabled={locked} className="tabular-nums">
          {saving ? "넣는 중" : liveCount > 0 ? `음식 ${liveCount}개 냉장고에 넣기` : "냉장고에 넣기"}
        </Button>
      </div>

      {existing && (
        <ExistingDialog
          key={existing.seq}
          matches={existing.matches}
          drafts={existing.drafts}
          onDone={(choices) => {
            setExisting(null);
            // 물은 때의 "오늘"이 지났어도 같은 재료를 보낸다. 서버가 오늘로 다시 보고, 바뀌었으면 다시 묻는다
            void save(existing.drafts, getTodayKST(), choices);
          }}
          onCancel={() => setExisting(null)}
        />
      )}

      <ReviewItemSheet
        key={sheet?.kind === "add" ? sheet.draft.key : (sheet?.key ?? "closed")}
        draft={sheetDraft}
        isNew={sheet?.kind === "add"}
        showIssues={sheet?.kind === "edit" && sheet.showIssues}
        ingredients={withAdded(ingredients, added)}
        aliases={aliases}
        onAdded={(row) => setAdded((prev) => withAdded(prev, [row]))}
        onDone={handleDone}
        onDelete={handleDelete}
        onClose={() => setSheet(null)}
      />

      {/* 재료 설정의 "저장하지 않은 변경"과 같은 모양이다 (MY-3) */}
      <Drawer open={askOpen} onOpenChange={setAskOpen}>
        <DrawerContent className="mx-auto max-w-[480px] pb-[env(safe-area-inset-bottom)]">
          <div className="flex flex-col gap-5 p-4 text-ink">
            <DrawerTitle className="text-[17px] font-bold">고친 내용이 사라짐</DrawerTitle>
            <div className="flex flex-col gap-2">
              <Button type="button" variant="main" size="cta" onClick={() => setAskOpen(false)}>
                계속 고치기
              </Button>
              <Button type="button" variant="sub" size="cta" onClick={asking === "retry" ? retry : retake}>
                {asking === "retry" ? "다시 시도" : RETAKE_LABELS[sourceType]}
              </Button>
            </div>
          </div>
        </DrawerContent>
      </Drawer>
    </FlowScreen>
  );
}

// 묶음 하나: 점, 이름, 개수, 아래 선 (시안 07-2). 카드로 감싸지 않고 구분선 있는 목록으로 둔다 (DESIGN.md 3장)
function Group({
  title,
  count,
  tone,
  children,
}: {
  title: string;
  count: number;
  tone: "warn" | "main";
  children: ReactNode;
}) {
  return (
    <section className="mt-4.5">
      <h3 className="flex h-7.5 items-center gap-1.5 border-b border-line text-[13px] font-bold">
        <span aria-hidden className={cn("size-1.5 rounded-full", tone === "warn" ? "bg-warn" : "bg-main")} />
        {title}
        <span className={cn("tabular-nums", tone === "warn" ? "text-warn" : "text-main")}>{count}</span>
      </h3>
      <ul>{children}</ul>
    </section>
  );
}

function DeletedRow({ draft, onRestore }: { draft: ReviewDraft; onRestore: () => void }) {
  return (
    <li
      id={`review-${draft.key}`}
      tabIndex={-1}
      className="flex min-h-14 items-center justify-between gap-3 border-b border-line py-1.5 outline-none"
    >
      <p className="min-w-0 text-sm text-ink-sub break-keep wrap-anywhere">{draft.name ?? draft.raw_name} 삭제됨</p>
      <button
        type="button"
        onClick={onRestore}
        className="-mr-2 flex h-11 shrink-0 items-center rounded-sm px-2 text-sm font-semibold active:bg-ink/5"
      >
        되돌리기
      </button>
    </li>
  );
}

// 고치면 줄이 다른 묶음으로 옮겨 가고, 지우면 [되돌리기] 줄로 바뀐다. 눌렀던 줄이 없어져서 포커스를 잃으니 새 줄로 옮겨 준다.
// 화면 읽기 프로그램과 키보드가 그 줄에서 이어 가게 하려는 것이라, 버튼이 아니라 줄(li)에 두어 포커스 테두리가 보이지 않게 한다.
// 새 줄이 그려진 다음에 옮긴다
function focusEntry(key: string) {
  window.setTimeout(() => {
    document.getElementById(`review-${key}`)?.focus({ preventScroll: true });
  });
}
