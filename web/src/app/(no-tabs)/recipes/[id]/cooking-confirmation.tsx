"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Drawer, DrawerContent, DrawerTitle, DrawerTrigger } from "@/components/ui/drawer";
import { CHOICE } from "@/components/form-styles";
import { IngredientThumb } from "@/components/ingredient/ingredient-thumb";
import { Button, buttonVariants } from "@/components/ui/button";
import { completionItem, cookingStep, countUsedUp, formatCookingAmount } from "@/lib/cooking-amount";
import type { CookTicket } from "@/lib/cook-ticket";
import type { CookingIngredient } from "@/lib/recipe-detail-data";
import { cn } from "@/lib/utils";
import { CookTicketDialog } from "./cook-ticket";
import { UsageStepper } from "./usage-stepper";

type Props = {
  recipeId: number;
  ingredients: CookingIngredient[];
  /** 레시피에 양념이 있으면 목록에 없는 까닭을 알린다 */
  hasSeasoning: boolean;
};

/** 처음에 넣어 둘 사용량. 레시피 기준 양이고, 보유량보다 많으면 보유량이다 */
function defaultUsage(item: Extract<CookingIngredient, { mode: "quantity" }>) {
  return Math.min(item.held, Number(formatCookingAmount(item.quantity)));
}

export function CookingConfirmation({ recipeId, ingredients, hasSeasoning }: Props) {
  const [saved, setSaved] = useState(false);
  // 저장 뒤 재료가 바뀌면 아래 Form은 key가 바뀌어 새로 그려진다. 티켓은 그대로 떠 있게 여기에 둔다
  const [ticket, setTicket] = useState<CookTicket | null>(null);
  // 창을 열어 둔 사이 재고가 바뀌어 거절된 까닭. 재고를 다시 읽으면 아래 Form이 새로 그려지며 창이 닫혀서 여기에 둔다
  const [rejected, setRejected] = useState<string | null>(null);
  return <>
    <CookingConfirmationForm
      key={JSON.stringify(ingredients)}
      recipeId={recipeId}
      ingredients={ingredients}
      hasSeasoning={hasSeasoning}
      onSaved={(next) => {
        setTicket(next);
        // 저장은 됐는데 티켓을 못 읽었을 때만 글자로 알린다
        setSaved(next === null);
      }}
      onRejected={setRejected}
      onStart={() => {
        setSaved(false);
        setRejected(null);
      }}
    />
    {saved && <p role="status" className="mt-2 text-center text-sm text-ink-sub">재고 반영됨</p>}
    {rejected && <p role="status" className="mt-2 text-center text-sm text-warn">{rejected}</p>}
    <CookTicketDialog ticket={ticket} />
  </>;
}

function CookingConfirmationForm({ recipeId, ingredients, hasSeasoning, onSaved, onRejected, onStart }: Props & { onSaved: (ticket: CookTicket | null) => void; onRejected: (reason: string) => void; onStart: () => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const requestIdRef = useRef<string | null>(null);
  const pendingBodyRef = useRef<string | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 재료별 사용량. 단위를 바꿀 수 없거나 수량이 없는 재료는 전부 쓰면 1, 안 쓰면 0이다 */
  const [usage, setUsage] = useState<Record<number, number>>(() =>
    Object.fromEntries(ingredients.map((item) => [item.ingredientId, item.mode === "quantity" ? defaultUsage(item) : 0])),
  );

  const storageKey = `cooking-submission:${recipeId}`;

  const used = (item: CookingIngredient) => usage[item.ingredientId] ?? 0;
  const setUsed = (item: CookingIngredient, value: number) =>
    setUsage((current) => ({ ...current, [item.ingredientId]: value }));
  /** 보유량을 전부 쓰는 재료 */
  const emptied = ingredients.filter((item) => (item.mode === "all" ? used(item) > 0 : used(item) > 0 && used(item) >= item.held));
  // 저장한 뒤 뜨는 티켓의 `냉털 성공 +N`과 같은 수다
  const usedUp = ingredients.reduce(
    (count, item) =>
      count + (item.mode === "all" ? (used(item) > 0 ? item.stockCount : 0) : countUsedUp(item.stocks, used(item))),
    0,
  );
  const saved = emptied.length > 0;

  async function submit() {
    if (savingRef.current) return;
    if (!pendingBodyRef.current) {
      const items = ingredients.flatMap((item) => completionItem(item, used(item)) ?? []);
      requestIdRef.current = crypto.randomUUID();
      pendingBodyRef.current = JSON.stringify({ request_id: requestIdRef.current, recipe_id: recipeId, ingredients: items });
      sessionStorage.setItem(storageKey, pendingBodyRef.current);
    }

    savingRef.current = true;
    setSaving(true);
    setError(null);
    onStart();
    try {
      const response = await fetch("/api/recipes/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: pendingBodyRef.current,
      });
      const result = await response.json() as { ok: boolean; reason?: string; ticket?: CookTicket | null };
      if (result.ok) {
        requestIdRef.current = null;
        pendingBodyRef.current = null;
        sessionStorage.removeItem(storageKey);
        setUncertain(false);
        onSaved(result.ticket ?? null);
        setOpen(false);
        router.refresh();
        return;
      }
      if (result.reason === "bad_request" || result.reason === "not_found" || result.reason === "not_logged_in") {
        requestIdRef.current = null;
        pendingBodyRef.current = null;
        sessionStorage.removeItem(storageKey);
        setUncertain(false);
      } else {
        setUncertain(true);
      }
      const message = result.reason === "not_logged_in" ? "로그인 필요" :
        result.reason === "not_found" ? "재고가 바뀜 · 다시 확인" :
        result.reason === "bad_request" ? "사용량 또는 재고 확인" : "저장 여부 미확인 · 같은 요청 다시 확인";
      setError(message);
      // 다른 기기에서 재고를 지웠거나 수량을 비운 경우다. 다시 읽지 않으면 옛 재고로 같은 오류가 되풀이된다
      if (result.reason === "not_found" || result.reason === "bad_request") {
        onRejected(message);
        router.refresh();
      }
    } catch (cause) {
      console.error("요리 완료 요청 실패", cause);
      setUncertain(true);
      setError("저장 여부 미확인 · 같은 요청 다시 확인");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <Drawer open={open} onOpenChange={(next) => {
      if (saving) return;
      if (next) {
        onStart();
        const pending = sessionStorage.getItem(storageKey);
        if (pending) {
          pendingBodyRef.current = pending;
          setUncertain(true);
          setError("저장 여부 미확인 · 같은 요청 다시 확인");
        }
      }
      setOpen(next);
    }}>
      <DrawerTrigger className={cn(buttonVariants({ variant: "main", size: "cta" }), "w-full")}>요리 완료</DrawerTrigger>
      {uncertain && <p role="status" className="mt-2 text-center text-sm text-ink-sub">저장 확인 필요</p>}
      <DrawerContent className="mx-auto max-w-[480px]">
        <div className="flex min-h-0 flex-1 flex-col text-ink">
          <DrawerTitle className="px-4 pt-5 text-xl font-extrabold">사용량 확인</DrawerTitle>
          {ingredients.length > 0 && (
            <p aria-hidden className="mx-4 mt-3 flex justify-between border-b border-line pb-1.5 text-xs font-semibold text-ink-sub">
              <span>재료</span>
              <span>실제 사용량</span>
            </p>
          )}

          {/* 창 높이는 화면 높이에서 제한된다. 재료가 많으면 이 안에서 스크롤한다. fieldset은 스스로 줄어들지 않아 밖에서 감싼다 */}
          <div className="min-h-0 flex-1 overflow-y-auto px-4">
            <fieldset disabled={saving || uncertain} className="min-w-0">
              {ingredients.length === 0 ? (
                <p className="py-6 text-ink-sub">차감할 재료 없음</p>
              ) : (
                <ul>
                  {ingredients.map((item) => (
                    <li key={item.ingredientId} className="flex min-h-19 items-center gap-3 border-b border-line py-4">
                      <IngredientThumb name={item.name} />
                      <span className="flex min-w-0 flex-1 flex-col gap-px break-keep wrap-anywhere">
                        <span className="text-[15px] font-semibold">{item.name}</span>
                        {item.recipeAmount && (
                          <span className="text-xs text-ink-sub tabular-nums">레시피 기준 {item.recipeAmount}</span>
                        )}
                        {item.mode === "all" && item.heldAmount && (
                          <span className="text-xs text-ink-sub tabular-nums">보유 {item.heldAmount}</span>
                        )}
                      </span>
                      {item.mode === "quantity" ? (
                        <UsageStepper
                          name={item.name}
                          unit={item.unit}
                          value={used(item)}
                          held={item.held}
                          step={cookingStep(Math.min(item.quantity, item.held), item.unit)}
                          onChange={(value) => setUsed(item, value)}
                        />
                      ) : (
                        <div role="radiogroup" aria-label={`${item.name} 사용량`} className="flex shrink-0 gap-1.5">
                          {([[0, "안 씀"], [1, "전부 사용"]] as const).map(([value, label]) => (
                            <label key={value} className={cn(CHOICE, "px-2.5 text-[13px]")}>
                              <input
                                type="radio"
                                name={`used-${item.ingredientId}`}
                                checked={used(item) === value}
                                onChange={() => setUsed(item, value)}
                                className="sr-only"
                              />
                              {label}
                            </label>
                          ))}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </fieldset>
          </div>

          <div className="flex shrink-0 flex-col gap-3 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)]">
            {hasSeasoning && <p className="-mt-1 text-xs text-ink-sub">양념은 차감 없음</p>}
            {/* 상자가 나타날 때 창이 커져 누르던 버튼이 밀리지 않게, 없을 때도 자리는 비워 둔다. 잠긴 동안에는 바뀌지 않으니 비우지 않는다 */}
            {ingredients.length > 0 && (saved || !uncertain) && (
              <div
                className={cn("flex min-h-15 items-center gap-3 rounded-sm bg-saved px-3.5 py-2.5", !saved && "invisible")}
              >
                {saved && (
                  <>
                    <IngredientThumb name={emptied[0].name} />
                    <span className="flex min-w-0 flex-col gap-px break-keep wrap-anywhere">
                      <b className="text-[15px] font-extrabold tabular-nums">냉털 성공 +{usedUp}</b>
                      <span className="text-xs text-saved-ink">{emptied.map((item) => item.name).join(", ")} 다 씀</span>
                    </span>
                  </>
                )}
              </div>
            )}
            {error && <p role="alert" className="text-sm text-warn">{error}</p>}
            <Button type="button" variant="main" size="cta" disabled={saving} onClick={submit}>
              {saving ? "저장 중" : uncertain ? "같은 요청 다시 확인" : ingredients.length > 0 ? "냉장고에서 사용량 빼기" : "완료"}
            </Button>
            {uncertain && (
              <Button type="button" variant="ghost" disabled={saving} onClick={() => setOpen(false)} className="h-11 rounded-sm text-[15px] font-semibold text-ink-sub">
                닫기
              </Button>
            )}
          </div>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
