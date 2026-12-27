"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { Check, ChevronLeft } from "lucide-react";
import { getIngredientPhoto } from "@/components/ingredient/ingredient-photos";
import { formatQuantity, formatUntil } from "@/components/ingredient/format";
import { mergedQuantity, type ExistingMatch, type MergeChoice } from "@/lib/batch-merge";
import type { ReviewDraft } from "@/lib/review-draft";
import { cn } from "@/lib/utils";

/** 창이 흐려지며 내려가는 시간 (globals.css의 .fm-dialog.is-closing, 털기 완료 창과 같다) */
const DIALOG_CLOSE_MS = 450;

type Pick = "merge" | "new";

// "이미 있는 재료" 창 (시안 07-2 ScanDup, ScanDupOk). [음식 N개 냉장고에 넣기]를 눌렀는데 냉장고에 더할 수 있는 묶음이 있으면 뜬다.
// 언제 뜨는지는 lib/batch-merge.ts가 정한다: 같은 곳·같은 재료·같은 단위에 소비기한이 같은 묶음이 있거나, 새 재료의 소비기한을 몰라서 물어야 할 때.
// 재료마다 한 장씩 [기존 재료에 더하기] / [다른 소비기한으로 저장]을 고르고, 다 고르면 "이대로 등록할까요?"로 한 번 더 묻는다.
// [이전]으로 앞 재료로 돌아가면 고른 버튼에 체크가 있다. [아니오]는 마지막 재료로 돌아간다.
// 어두운 곳을 누르거나 뒤로·Esc를 누르면 고른 것을 버리고 확인 화면으로 돌아간다. 저장은 하지 않는다
export function ExistingDialog({
  matches,
  drafts,
  onDone,
  onCancel,
}: {
  matches: readonly ExistingMatch[];
  /** 저장 요청에 보낸 재료. match.index가 이 순서다 */
  drafts: readonly ReviewDraft[];
  onDone: (choices: MergeChoice[]) => void;
  onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState(0);
  const [picks, setPicks] = useState<(Pick | undefined)[]>([]);
  const [confirming, setConfirming] = useState(false);
  // [예]로 닫았는지. 닫히는 길(바깥 누름, Esc, [예])이 모두 close 이벤트를 지나서 여기서 가른다
  const confirmed = useRef(false);
  const timer = useRef(0);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => {
      window.clearTimeout(timer.current);
      element?.close();
    };
  }, []);

  const total = matches.length;
  const match = matches[Math.min(step, total - 1)];
  const nameOf = (index: number) => drafts[index]?.name ?? drafts[index]?.raw_name ?? "";
  const amount = (quantity: number, unit: string) => `${formatQuantity(quantity)}${unit}`;

  function choose(pick: Pick) {
    const next = picks.slice();
    next[step] = pick;
    setPicks(next);
    if (step < total - 1) setStep(step + 1);
    else setConfirming(true);
  }

  // 바깥을 누르면 털기 완료 창처럼 흐려지며 내려간 뒤 닫는다
  function close() {
    const element = dialog.current;
    if (!element?.open || element.classList.contains("is-closing")) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return element.close();
    element.classList.add("is-closing");
    timer.current = window.setTimeout(() => element.close(), DIALOG_CLOSE_MS);
  }

  function confirm() {
    confirmed.current = true;
    dialog.current?.close();
  }

  // 등록 확인 창의 요약. 물은 재료는 고른 것, 나머지는 이름을 모아 "새로 넣음"
  const asked = new Set(matches.map((m) => m.index));
  const others = [...new Set(drafts.flatMap((draft, index) => (asked.has(index) ? [] : [nameOf(index)])))];
  const summary = [
    ...matches.map((m, i) => ({
      key: `m${m.index}`,
      name: nameOf(m.index),
      text: picks[i] === "merge" ? "기존 재료에 더함" : "다른 소비기한으로 저장",
    })),
    ...(others.length > 0 ? [{ key: "others", name: others.join(" · "), text: "새로 넣음" }] : []),
  ];

  return (
    <dialog
      ref={dialog}
      aria-labelledby="existing-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      onClose={(event) => {
        event.currentTarget.classList.remove("is-closing");
        // close 이벤트는 닫은 뒤 한 박자 늦게 온다. 그사이 다시 열렸으면(개발 모드에서 두 번 붙였다 뗌) 지난 닫힘이라 무시한다
        if (event.currentTarget.open) return;
        if (confirmed.current) {
          onDone(matches.map((m, i) => ({ index: m.index, merge_into: picks[i] === "merge" ? m.batch.id : null })));
        } else {
          onCancel();
        }
      }}
      className="fm-dialog m-auto w-[calc(min(100vw,480px)-48px)] max-w-none rounded-sm bg-card text-ink shadow-dialog backdrop:bg-dialog-dim"
    >
      {confirming ? (
        <div className="flex flex-col gap-3 px-4 pt-5.5 pb-4">
          <h2 id="existing-title" className="text-center text-[19px] font-extrabold">
            이대로 등록할까요?
          </h2>
          <dl className="flex flex-col gap-1.5 rounded-sm bg-chip px-3 py-2.5 text-[13px] text-ink-sub">
            {summary.map((row) => (
              <div key={row.key} className="flex justify-between gap-2">
                <dt className="min-w-0 break-keep wrap-anywhere">{row.name}</dt>
                <dd className="shrink-0 font-bold text-ink">{row.text}</dd>
              </div>
            ))}
          </dl>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setConfirming(false);
                setStep(total - 1);
              }}
              className="h-[50px] flex-1 rounded-sm border border-line-strong bg-background text-base font-bold active:bg-muted"
            >
              아니오
            </button>
            <button
              type="button"
              onClick={confirm}
              className="h-[50px] flex-1 rounded-sm bg-main text-base font-bold text-main-foreground active:bg-main/90"
            >
              예
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5 px-4 pt-4.5 pb-2">
          <div className="flex items-center justify-between">
            <h2 id="existing-title" className="text-[13px] font-bold text-warn">
              이미 있는 재료
            </h2>
            <span className="rounded-sm bg-chip px-2 py-0.5 text-[13px] font-bold text-ink-sub tabular-nums">
              {step + 1}/{total}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <MatchPhoto name={drafts[match.index]?.name ?? null} />
            <b className="min-w-0 text-[19px] font-extrabold break-keep wrap-anywhere">{nameOf(match.index)}</b>
          </div>
          <dl className="flex flex-col gap-1 rounded-sm bg-chip px-3 py-2.5 text-[13px] text-ink-sub">
            <div className="flex justify-between gap-2">
              <dt className="shrink-0">있는 묶음</dt>
              <dd className="text-right font-bold text-ink tabular-nums">
                {formatUntil(match.batch.expires_at)} {amount(match.batch.quantity, match.batch.unit)}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="shrink-0">새로 넣는 양</dt>
              <dd className="text-right font-bold text-ink tabular-nums">
                {formatUntil(match.incoming.expires_at)} {amount(match.incoming.quantity, match.incoming.unit)}
              </dd>
            </div>
          </dl>
          <ChoiceButton
            picked={picks[step] === "merge"}
            onClick={() => choose("merge")}
            label="기존 재료에 더하기"
            detail={`총 ${amount(mergedQuantity(match), match.batch.unit)}`}
            tone="sub"
          />
          <ChoiceButton
            picked={picks[step] === "new"}
            onClick={() => choose("new")}
            label="다른 소비기한으로 저장"
            detail={amount(match.incoming.quantity, match.incoming.unit)}
            tone="main"
          />
          <div className="flex h-11 items-center">
            <button
              type="button"
              onClick={() => setStep(step - 1)}
              disabled={step === 0}
              className="flex h-11 items-center gap-0.5 rounded-sm px-1.5 text-[15px] font-semibold active:bg-ink/5 disabled:opacity-35"
            >
              <ChevronLeft aria-hidden className="size-4.5" strokeWidth={2.2} />
              이전
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}

// 고른 쪽 두 버튼. 앞 재료로 돌아오면 고른 버튼에 체크가 있고, 흰 버튼은 테두리도 초록이 된다 (시안 07-2)
function ChoiceButton({
  picked,
  onClick,
  label,
  detail,
  tone,
}: {
  picked: boolean;
  onClick: () => void;
  label: string;
  detail: string;
  tone: "main" | "sub";
}) {
  return (
    <button
      type="button"
      aria-pressed={picked}
      onClick={onClick}
      className={cn(
        "flex min-h-13 items-center gap-2 rounded-sm px-3.5 py-2 text-left",
        tone === "main"
          ? "bg-main text-main-foreground active:bg-main/90"
          : cn("border bg-background active:bg-muted", picked ? "border-2 border-main" : "border-line-strong"),
      )}
    >
      <b className="min-w-0 text-base font-extrabold break-keep">{label}</b>
      <span
        className={cn(
          "ml-auto shrink-0 text-[12.5px] font-medium tabular-nums",
          tone === "main" ? "text-main-foreground/85" : "text-ink-muted",
        )}
      >
        {detail}
      </span>
      {picked && (
        <Check
          aria-hidden
          className={cn("size-4.5 shrink-0", tone === "main" ? "text-main-foreground" : "text-main")}
          strokeWidth={2.6}
        />
      )}
    </button>
  );
}

// 재료 사진 48px. 사진이 없는 재료는 자리를 두지 않는다
function MatchPhoto({ name }: { name: string | null }) {
  const photo = name === null ? null : getIngredientPhoto(name);
  if (!photo) return null;
  return (
    <Image src={photo} alt="" width={48} height={48} unoptimized className="size-12 shrink-0 object-contain drop-shadow-photo" />
  );
}
