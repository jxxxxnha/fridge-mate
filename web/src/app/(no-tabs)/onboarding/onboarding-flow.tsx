"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { unstable_rethrow, useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { EXCLUDED_HINT, ExcludedPicker } from "@/components/ingredient/excluded-picker";
import type { ExcludedSelection } from "@/components/ingredient/excluded-selection";
import { STAPLE_HINT } from "@/components/ingredient/ingredient-checklist";
import { IngredientPhotoGrid } from "@/components/ingredient/ingredient-photo-grid";
import type { DictionaryAlias, SelectedIngredient } from "@/components/ingredient/ingredient-search";
import { ImageConsentText } from "@/components/image-consent-text";
import { afterSkipPath, DISCOVER_PATH, onboardingPath } from "@/lib/safe-next-path";
import { cn } from "@/lib/utils";
import { giveImageConsentInOnboarding } from "../consent/actions";
import { completeOnboarding, type OnboardingResult } from "./actions";
import { INGREDIENTS_HINT, IngredientsStep } from "./ingredients-step";
import { toSelection } from "./selection";

type Item = { id: number; name: string };

// 단계 순서. 사진 보관 동의(PRIV-2)는 아직 동의하지 않은 사람에게만 맨 앞에 보인다
const STEPS_WITH_CONSENT = ["consent", "ingredients", "staples", "excluded"] as const;
const STEPS_WITHOUT_CONSENT = ["ingredients", "staples", "excluded"] as const;

// 재료를 고르는 단계의 제목과 설명
const PICK_STEPS = {
  ingredients: { title: "집에 있는 식재료", hint: INGREDIENTS_HINT },
  staples: { title: "집에 있는 양념", hint: STAPLE_HINT },
  excluded: { title: "못 먹는 재료", hint: EXCLUDED_HINT },
} as const;

type Props = {
  /** 집에 있는 식재료로 고를 수 있는 사전의 재료 (기본 양념, 물, 직접 추가한 재료 제외) */
  foods: readonly Item[];
  /** 사전에서 기본 양념으로 표시한 재료 (물 제외). 사진 표 */
  seasonings: readonly Item[];
  /** 못 먹는 재료로 고를 수 있는 사전 전체 (물 제외) */
  ingredients: readonly Item[];
  aliases: readonly DictionaryAlias[];
  /** 온보딩 전에 재료 설정에서 미리 고른 것. 골라진 채로 시작한다 */
  savedStapleIds: readonly number[];
  savedExcluded: ExcludedSelection;
  /** 마친 뒤 갈 주소 (page.tsx가 safeNextPath로 거른 값) */
  next: string;
  /** 사진 보관 동의 단계를 보여 줄지. 이미 동의했으면 false */
  askConsent: boolean;
};

// Next.js는 떠난 화면을 숨겨 두었다가 다시 보여 준다 (Activity). 온보딩을 나가서 재료 설정에서 못 먹는 재료를 고르고
// 다시 오면, 예전 화면이 남아 그 재료가 빠진 채로 저장된다. 그래서 새로 들어올 때마다 저장된 설정에서 시작한다 (재료 설정과 같은 방법)
export function OnboardingFlow(props: Props) {
  const { bfcacheId } = useRouter();
  return <Flow key={bfcacheId} {...props} />;
}

function Flow({
  foods,
  seasonings,
  ingredients,
  aliases,
  savedStapleIds,
  savedExcluded,
  next,
  askConsent,
}: Props) {
  const router = useRouter();
  const steps = askConsent ? STEPS_WITH_CONSENT : STEPS_WITHOUT_CONSENT;
  const [stepIndex, setStepIndex] = useState(0);
  const step = steps[stepIndex];
  // [동의]는 누르는 즉시 저장한다. 고른 재료 저장(saving)과 따로 센다
  const [consenting, startConsenting] = useTransition();
  // 동의가 저장되면 동의 단계로 돌아갈 수 없게 한다. 돌아가서 [나중에]를 누르면
  // 동의가 취소된 것처럼 보이지만 실제로는 저장된 채로 남기 때문이다. [나중에]로 넘어간 경우만 돌아갈 수 있다
  const [consentSaved, setConsentSaved] = useState(false);
  const canGoBack = stepIndex > 0 && !(consentSaved && steps[stepIndex - 1] === "consent");
  // 냉장고에 넣을 식재료. 고른 것은 단계를 오가도 남도록 모두 여기서 들고 있는다
  const [owned, setOwned] = useState<readonly SelectedIngredient[]>([]);
  // 재료 설정에서 미리 고르지 않았으면 모두 빈 칸이다. 체크하지 않아도 추천 수는 줄지 않는다 (설계 문서 4장 레시피 추천 2번)
  const [staples, setStaples] = useState<ReadonlySet<number>>(() => new Set(savedStapleIds));
  // 고른 순서대로 칩을 쌓는다. 묶음이 재료보다 앞이다
  const [excluded, setExcluded] = useState(savedExcluded);
  // 처음에 골라진 채로 보여 준 것. 여기서 빠진 것만 사용자가 뺀 것이다.
  // 동의를 저장하면 서버가 화면을 다시 그려서 props가 바뀔 수 있다. 그때 새로 온 것은 보여 준 적이 없어서 처음 값을 들고 있는다
  const [shown] = useState(() => ({
    stapleIds: savedStapleIds,
    excludedIds: savedExcluded.items.map((item) => item.id),
    groups: savedExcluded.groups,
  }));
  const [saving, startSaving] = useTransition();
  const [saveError, setSaveError] = useState<OnboardingResult | null>(null);
  const busy = saving || consenting;

  function showStep(index: number) {
    setStepIndex(index);
    // 작은 화면에서 동의 문구를 내려 읽은 뒤에도 다음 단계가 맨 위(제목)부터 보이게 한다
    window.scrollTo(0, 0);
  }

  function goTo(index: number) {
    setSaveError(null);
    showStep(index);
  }

  // 동의 단계의 [동의]. 저장되면 다음 단계(집에 있는 식재료)로 간다. [나중에]는 저장 없이 넘어간다
  function consent() {
    if (busy) return;
    setSaveError(null);
    startConsenting(async () => {
      try {
        const result = await giveImageConsentInOnboarding();
        if (result.status === "error") setSaveError(result);
        else {
          setConsentSaved(true);
          showStep(stepIndex + 1);
        }
      } catch (error) {
        // 서버에 닿지 못함 (인터넷 끊김 등)
        console.error("온보딩: 동의 저장 요청 실패", error);
        setSaveError({ status: "error", message: "저장 실패" });
      }
    });
  }

  function toggleStaple(id: number, checked: boolean) {
    setStaples((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  const selection = toSelection({ owned, staples, excluded, shown });

  // [건너뛰기]. 고른 것이 없으면 저장하지 않고 레시피 넘겨 보기로 간다. 온보딩을 마친 것으로 적지 않아서,
  // 거기서 [내 재료로 추천받기]와 [못 먹는 재료 고르기]를 계속 볼 수 있다. 고른 것이 있으면 잃지 않게 저장한다.
  // 냉장고에서 온 사람은 고른 것이 없어도 저장한다. 마친 것으로 적지 않으면 냉장고가 다시 여기로 보낸다
  function skip() {
    if (busy) return;
    const to = afterSkipPath(next);
    if (to === DISCOVER_PATH && !selection.isChanged) router.replace(to);
    else save(to);
  }

  // 그때까지 고른 것을 저장하고 to 주소로 간다. [완료]는 next(기본은 홈)로 간다
  function save(to: string) {
    if (busy) return;
    setSaveError(null);
    startSaving(async () => {
      // 성공하면 서버가 to 주소로 보내므로 돌아오는 값이 없다. 실패했을 때만 이유가 온다.
      // 고른 것은 그대로 둔다. 다시 누르면 같은 값으로 저장한다
      try {
        const result = await completeOnboarding(
          selection.ingredientIds,
          selection.stapleIds,
          selection.excludedIds,
          selection.removedStapleIds,
          selection.removedExcludedIds,
          to,
          selection.excludedGroups,
          selection.removedGroupKeys,
        );
        if (result?.status === "error") setSaveError(result);
      } catch (error) {
        // 저장에 성공하면 서버의 redirect가 Next.js 내부 신호(NEXT_REDIRECT)를 던져서 여기로 온다.
        // 실패가 아니니 Next.js에 돌려준다. 잡아 두면 화면이 넘어가면서 "저장 실패"가 같이 뜬다
        unstable_rethrow(error);
        // 서버에 닿지 못함 (인터넷 끊김 등)
        console.error("온보딩: 저장 요청 실패", error);
        setSaveError({ status: "error", message: "저장 실패" });
      }
    });
  }

  return (
    // 시안 12, 13, 14. 뒤로 가기가 앞 단계로 가야 해서 FlowScreen을 쓰지 않고 같은 배경만 깐다.
    // 바깥 틀(no-tabs layout)이 홈 바 자리를 비워 두므로 배경을 그 자리까지 늘리고, 아래 고정 바가 그만큼 비운다
    <div className="-mb-[env(safe-area-inset-bottom)] flex flex-1 flex-col bg-screen text-ink">
      <header className="flex h-14 items-center justify-between pr-2 pl-1.5">
        <div className="flex items-center gap-0.5">
          {canGoBack && (
            <button
              type="button"
              aria-label="뒤로 가기"
              onClick={() => goTo(stepIndex - 1)}
              disabled={busy}
              className="flex size-11 items-center justify-center rounded-full active:bg-ink/5 disabled:opacity-50"
            >
              <ChevronLeft className="size-6" />
            </button>
          )}
          <p className={cn("text-[13px] font-bold tabular-nums text-main", !canGoBack && "pl-3.5")}>
            <span aria-hidden>
              {stepIndex + 1}/{steps.length}
            </span>
            <span className="sr-only">
              {steps.length}단계 중 {stepIndex + 1}단계
            </span>
          </p>
        </div>
        {/* 못 먹는 재료 단계에서는 [완료]와 하는 일이 같고, 동의 단계에는 [나중에]가 있어서 식재료와 양념 단계에만 둔다 */}
        {(step === "ingredients" || step === "staples") && (
          <Button
            type="button"
            variant="ghost"
            onClick={skip}
            disabled={busy}
            className="h-11 rounded-sm px-2 text-sm font-semibold text-ink-sub active:bg-ink/5"
          >
            {saving ? "저장 중" : "건너뛰기"}
          </Button>
        )}
      </header>

      {step === "consent" ? (
        <section aria-labelledby="onboarding-consent" className="flex flex-1 flex-col gap-3 px-5 pt-1 pb-8">
          <h1 id="onboarding-consent" className="text-2xl font-extrabold">
            사진 보관 동의
          </h1>
          <ImageConsentText />
        </section>
      ) : (
        <section aria-labelledby="onboarding-pick" className="flex flex-1 flex-col px-4 pt-1 pb-8">
          {/* 단계 막대. 위쪽 줄의 1/4과 같은 내용이라 읽기 프로그램에는 알리지 않는다 */}
          <div aria-hidden className="mx-1 mt-0.5 mb-3.5 flex gap-1.5">
            {steps.map((name, index) => (
              <span
                key={name}
                className={cn("h-1 flex-1 rounded-full", index <= stepIndex ? "bg-main" : "bg-line")}
              />
            ))}
          </div>
          <h1 id="onboarding-pick" className="mx-1 text-[26px] leading-tight font-extrabold">
            {PICK_STEPS[step].title}
          </h1>
          <p className="mx-1 mt-2 mb-4 text-sm text-ink-sub">{PICK_STEPS[step].hint}</p>
          {step === "ingredients" ? (
            <IngredientsStep
              ingredients={foods}
              aliases={aliases}
              picked={owned}
              onChange={setOwned}
              nextStep={seasonings}
              disabled={busy}
            />
          ) : step === "staples" ? (
            <>
              <IngredientPhotoGrid
                label="집에 있는 양념"
                items={seasonings}
                checked={staples}
                onToggle={toggleStaple}
                disabled={busy}
              />
              <p className="mx-1 mt-3.5 text-[13px] font-bold text-main">{staples.size}개 선택</p>
            </>
          ) : (
            <ExcludedPicker
              screen="onboarding"
              ingredients={ingredients}
              aliases={aliases}
              excluded={excluded}
              onChange={setExcluded}
              disabled={busy}
            />
          )}
        </section>
      )}

      {/* 주 버튼은 하나, 하단 고정 */}
      <div className="sticky bottom-0 flex flex-col gap-2 border-t border-line-strong bg-background px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)]">
        {saveError && (
          <div className="flex items-center justify-between gap-3">
            <p role="alert" className="text-warn">
              {saveError.message}
            </p>
            {saveError.needsLogin && (
              <Link
                // 다시 로그인하면 온보딩으로 돌아온다. next는 온보딩을 마친 뒤에 갈 곳이다
                href={`/login?${new URLSearchParams({ next: onboardingPath(next) })}`}
                className={cn(buttonVariants({ variant: "sub", size: "cta" }), "h-11 shrink-0")}
              >
                로그인
              </Link>
            )}
          </div>
        )}
        {step === "consent" ? (
          <>
            <Button type="button" variant="main" size="cta" onClick={consent} disabled={busy}>
              {consenting ? "저장 중" : "동의"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => goTo(stepIndex + 1)}
              disabled={busy}
              className="h-11 rounded-sm text-[15px] font-semibold text-ink-sub"
            >
              나중에
            </Button>
          </>
        ) : step === "excluded" ? (
          <Button type="button" variant="main" size="cta" onClick={() => save(next)} disabled={busy}>
            {saving ? "저장 중" : "완료"}
          </Button>
        ) : (
          <Button
            type="button"
            variant="main"
            size="cta"
            onClick={() => goTo(stepIndex + 1)}
            disabled={busy}
          >
            다음
          </Button>
        )}
      </div>
    </div>
  );
}
