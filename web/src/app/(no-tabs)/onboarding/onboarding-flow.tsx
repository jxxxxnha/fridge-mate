"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { Check, ChevronLeft, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  IngredientSearch,
  type DictionaryAlias,
  type SelectedIngredient,
} from "@/components/ingredient/ingredient-search";
import { ImageConsentText } from "@/components/image-consent-text";
import { giveImageConsentInOnboarding } from "../consent/actions";
import { completeOnboarding, type OnboardingResult } from "./actions";

type Item = { id: number; name: string };

// 단계 순서. 사진 보관 동의(PRIV-2)는 아직 동의하지 않은 사람에게만 맨 앞에 보인다
const STEPS_WITH_CONSENT = ["consent", "staples", "excluded"] as const;
const STEPS_WITHOUT_CONSENT = ["staples", "excluded"] as const;

export function OnboardingFlow({
  seasonings,
  ingredients,
  aliases,
  next,
  askConsent,
}: {
  /** 사전에서 기본 양념으로 표시한 재료 (물 제외). 체크 목록 */
  seasonings: readonly Item[];
  /** 못 먹는 재료로 고를 수 있는 사전 전체 (물 제외) */
  ingredients: readonly Item[];
  aliases: readonly DictionaryAlias[];
  /** 마친 뒤 갈 주소 (page.tsx가 safeNextPath로 거른 값) */
  next: string;
  /** 사진 보관 동의 단계를 보여 줄지. 이미 동의했으면 false */
  askConsent: boolean;
}) {
  const steps = askConsent ? STEPS_WITH_CONSENT : STEPS_WITHOUT_CONSENT;
  const [stepIndex, setStepIndex] = useState(0);
  const step = steps[stepIndex];
  // [동의]는 누르는 즉시 저장한다. 양념·못 먹는 재료 저장(saving)과 따로 센다
  const [consenting, startConsenting] = useTransition();
  // 동의가 저장되면 동의 단계로 돌아갈 수 없게 한다. 돌아가서 [나중에]를 누르면
  // 동의가 취소된 것처럼 보이지만 실제로는 저장된 채로 남기 때문이다. [나중에]로 넘어간 경우만 돌아갈 수 있다
  const [consentSaved, setConsentSaved] = useState(false);
  const canGoBack = stepIndex > 0 && !(consentSaved && steps[stepIndex - 1] === "consent");
  // 처음에는 모두 빈 칸이다. 체크하지 않아도 추천 수는 줄지 않는다 (설계 문서 4장 레시피 추천 2번)
  const [staples, setStaples] = useState<ReadonlySet<number>>(new Set());
  // 고른 순서대로 칩을 쌓는다
  const [excluded, setExcluded] = useState<readonly SelectedIngredient[]>([]);
  const [saving, startSaving] = useTransition();
  const [saveError, setSaveError] = useState<OnboardingResult | null>(null);
  const busy = saving || consenting;

  function goTo(index: number) {
    setSaveError(null);
    setStepIndex(index);
  }

  // 동의 단계의 [동의]. 저장되면 다음 단계(기본 양념)로 간다. [나중에]는 저장 없이 넘어간다
  function consent() {
    if (busy) return;
    setSaveError(null);
    startConsenting(async () => {
      try {
        const result = await giveImageConsentInOnboarding();
        if (result.status === "error") setSaveError(result);
        else {
          setConsentSaved(true);
          setStepIndex(stepIndex + 1);
        }
      } catch (error) {
        // 서버에 닿지 못함 (인터넷 끊김 등)
        console.error("온보딩: 동의 저장 요청 실패", error);
        setSaveError({ status: "error", message: "저장 실패" });
      }
    });
  }

  // 이미 고른 재료는 검색 결과에 다시 나오지 않게 한다
  const searchable = useMemo(() => {
    const picked = new Set(excluded.map((item) => item.id));
    return ingredients.filter((item) => !picked.has(item.id));
  }, [ingredients, excluded]);

  function toggleStaple(id: number, checked: boolean) {
    setStaples((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  // [완료]와 [건너뛰기] 모두 그때까지 고른 것을 저장하고 next 주소(기본은 냉장고)로 간다
  function save() {
    if (busy) return;
    setSaveError(null);
    startSaving(async () => {
      // 성공하면 서버가 next 주소로 보내므로 돌아오는 값이 없다. 실패했을 때만 이유가 온다.
      // 고른 것은 그대로 둔다. 다시 누르면 같은 값으로 저장한다
      try {
        const result = await completeOnboarding(
          [...staples],
          excluded.map((item) => item.id),
          next,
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
    <div className="flex flex-1 flex-col">
      <header className="flex h-14 items-center justify-between px-2">
        <div className="flex items-center gap-1">
          {canGoBack ? (
            <button
              type="button"
              aria-label="뒤로 가기"
              onClick={() => goTo(stepIndex - 1)}
              disabled={busy}
              className="flex size-11 items-center justify-center rounded-full active:bg-muted disabled:opacity-50"
            >
              <ChevronLeft className="size-6" />
            </button>
          ) : (
            // 뒤로 가기 자리를 비워 두어 단계마다 단계 표시가 같은 자리에 오게 한다
            <span className="size-11" aria-hidden />
          )}
          <p className="text-sm tabular-nums text-muted-foreground">
            <span aria-hidden>
              {stepIndex + 1}/{steps.length}
            </span>
            <span className="sr-only">
              {steps.length}단계 중 {stepIndex + 1}단계
            </span>
          </p>
        </div>
        {/* 못 먹는 재료 단계에서는 [완료]와 하는 일이 같고, 동의 단계에는 [나중에]가 있어서 양념 단계에만 둔다 */}
        {step === "staples" && (
          <Button
            type="button"
            variant="ghost"
            onClick={save}
            disabled={busy}
            className="h-11 px-3 text-base"
          >
            {saving ? "저장 중" : "건너뛰기"}
          </Button>
        )}
      </header>

      <div className="flex flex-1 flex-col gap-6 px-4 pb-8 pt-2">
        {step === "consent" ? (
          <section aria-labelledby="onboarding-consent" className="flex flex-col gap-4">
            <h1 id="onboarding-consent" className="text-2xl font-semibold">
              사진 보관 동의
            </h1>
            <ImageConsentText />
          </section>
        ) : step === "staples" ? (
          <section aria-labelledby="onboarding-staples" className="flex flex-col gap-4">
            <h1 id="onboarding-staples" className="text-2xl font-semibold">
              집에 있는 양념
            </h1>
            <fieldset disabled={busy} className="grid min-w-0 grid-cols-2 gap-2">
              <legend className="sr-only">집에 있는 양념</legend>
              {seasonings.map((item) => (
                <label
                  key={item.id}
                  className="group flex min-h-12 items-center gap-3 rounded-lg border border-border px-4 text-base active:bg-muted has-checked:border-primary has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-disabled:opacity-50"
                >
                  <input
                    type="checkbox"
                    className="sr-only"
                    checked={staples.has(item.id)}
                    onChange={(e) => toggleStaple(item.id, e.target.checked)}
                  />
                  {/* 색만으로 체크를 알리지 않게 체크 표시를 같이 그린다 (DESIGN.md 5장) */}
                  <span
                    aria-hidden
                    className="flex size-5 shrink-0 items-center justify-center rounded-sm border border-input group-has-checked:border-primary group-has-checked:bg-primary group-has-checked:text-primary-foreground"
                  >
                    <Check className="invisible size-4 group-has-checked:visible" />
                  </span>
                  {item.name}
                </label>
              ))}
            </fieldset>
          </section>
        ) : (
          <section aria-labelledby="onboarding-excluded" className="flex flex-col gap-4">
            <h1 id="onboarding-excluded" className="text-2xl font-semibold">
              못 먹는 재료
            </h1>
            {excluded.length > 0 && (
              <ul aria-label="고른 재료" className="flex flex-wrap gap-2">
                {excluded.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-label={`${item.name} 빼기`}
                      onClick={() =>
                        setExcluded((prev) => prev.filter((other) => other.id !== item.id))
                      }
                      disabled={busy}
                      className="flex h-11 items-center gap-1.5 rounded-full border border-border pl-4 pr-3 text-base active:bg-muted disabled:opacity-50"
                    >
                      {item.name}
                      <X className="size-4 text-muted-foreground" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <fieldset disabled={busy} className="min-w-0">
              <IngredientSearch
                ingredients={searchable}
                aliases={aliases}
                clearOnSelect
                onSelect={(item) =>
                  setExcluded((prev) =>
                    prev.some((other) => other.id === item.id) ? prev : [...prev, item],
                  )
                }
              />
            </fieldset>
          </section>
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
                // 다시 로그인하면 콜백이 온보딩 여부를 보고 온보딩으로 보낸다. next는 그 뒤에 갈 곳이다
                href={`/login?${new URLSearchParams({ next })}`}
                className="flex h-11 shrink-0 items-center rounded-lg border border-border px-4 text-base active:bg-muted"
              >
                로그인
              </Link>
            )}
          </div>
        )}
        {step === "consent" ? (
          <>
            <Button type="button" onClick={consent} disabled={busy} className="h-12 text-base">
              {consenting ? "저장 중" : "동의"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => goTo(stepIndex + 1)}
              disabled={busy}
              className="h-12 text-base"
            >
              나중에
            </Button>
          </>
        ) : step === "staples" ? (
          <Button
            type="button"
            onClick={() => goTo(stepIndex + 1)}
            disabled={busy}
            className="h-12 text-base"
          >
            다음
          </Button>
        ) : (
          <Button type="button" onClick={save} disabled={busy} className="h-12 text-base">
            {saving ? "저장 중" : "완료"}
          </Button>
        )}
      </div>
    </div>
  );
}
