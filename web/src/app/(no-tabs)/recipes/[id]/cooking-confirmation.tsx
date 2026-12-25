"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle, DrawerTrigger } from "@/components/ui/drawer";
import { formatCookingAmount } from "@/lib/cooking-amount";
import type { CookTicket } from "@/lib/cook-ticket";
import type { CookingIngredient } from "@/lib/recipe-detail-data";
import { CookTicketDialog } from "./cook-ticket";

type Props = { recipeId: number; ingredients: CookingIngredient[] };
type CompletionItem =
  | { ingredient_id: number; mode: "all" }
  | { ingredient_id: number; mode: "quantity"; quantity: number; unit: string };

export function CookingConfirmation({ recipeId, ingredients }: Props) {
  const [saved, setSaved] = useState(false);
  // 저장 뒤 재료가 바뀌면 아래 Form은 key가 바뀌어 새로 그려진다. 티켓은 그대로 떠 있게 여기에 둔다
  const [ticket, setTicket] = useState<CookTicket | null>(null);
  return <>
    <CookingConfirmationForm
      key={JSON.stringify(ingredients)}
      recipeId={recipeId}
      ingredients={ingredients}
      onSaved={(next) => {
        setTicket(next);
        // 저장은 됐는데 티켓을 못 읽었을 때만 글자로 알린다
        setSaved(next === null);
      }}
      onStart={() => setSaved(false)}
    />
    {saved && <p role="status" className="mt-2 text-center text-sm text-muted-foreground">재고 반영됨</p>}
    <CookTicketDialog ticket={ticket} />
  </>;
}

function CookingConfirmationForm({ recipeId, ingredients, onSaved, onStart }: Props & { onSaved: (ticket: CookTicket | null) => void; onStart: () => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const requestIdRef = useRef<string | null>(null);
  const pendingBodyRef = useRef<string | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<number, string>>({});
  const [amounts, setAmounts] = useState<Record<number, string>>(() =>
    // 재고 단위로 바꾼 긴 소수(0.333333…개)가 칸을 넘지 않게 줄여서 넣는다 (cooking-amount.ts)
    Object.fromEntries(ingredients.map((item) => [item.ingredientId, formatCookingAmount(item.quantity)])),
  );
  const [finished, setFinished] = useState<Record<number, boolean>>({});

  const storageKey = `cooking-submission:${recipeId}`;

  function validateAmount(value: string): string | null {
    const number = Number(value);
    return value.trim() !== "" && Number.isFinite(number) && number >= 0 ? null : "0 이상 입력";
  }

  async function submit() {
    if (savingRef.current) return;
    if (!pendingBodyRef.current) {
      const errors: Record<number, string> = {};
      for (const item of ingredients) {
        if (item.mode !== "quantity") continue;
        const problem = validateAmount(amounts[item.ingredientId] ?? "");
        if (problem) errors[item.ingredientId] = problem;
      }
      setFieldErrors(errors);
      if (Object.keys(errors).length > 0) return;

      const items: CompletionItem[] = [];
      for (const item of ingredients) {
        if (item.mode === "all") {
          if (finished[item.ingredientId]) items.push({ ingredient_id: item.ingredientId, mode: "all" });
          continue;
        }
        const quantity = Number(amounts[item.ingredientId]);
        if (quantity > 0 && item.unit) items.push({ ingredient_id: item.ingredientId, mode: "quantity", quantity, unit: item.unit });
      }
      requestIdRef.current = crypto.randomUUID();
      pendingBodyRef.current = JSON.stringify({ request_id: requestIdRef.current, recipe_id: recipeId, ingredients: items });
      sessionStorage.setItem(storageKey, pendingBodyRef.current);
    }

    savingRef.current = true;
    setSaving(true);
    setError(null);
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
        if (result.reason === "not_found") router.refresh();
      } else {
        setUncertain(true);
      }
      setError(result.reason === "not_logged_in" ? "로그인 필요" :
        result.reason === "not_found" ? "재고가 바뀜 · 다시 확인" :
        result.reason === "bad_request" ? "사용량 또는 재고 확인" : "저장 여부 미확인 · 같은 요청 다시 확인");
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
      <DrawerTrigger className="mx-auto block min-h-11 w-full max-w-2xl rounded-lg bg-primary px-4 font-semibold text-primary-foreground active:opacity-80">
        요리 완료
      </DrawerTrigger>
      {uncertain && <p role="status" className="mt-2 text-center text-sm text-muted-foreground">저장 확인 필요</p>}
      <DrawerContent>
        <DrawerHeader className="text-left">
          <DrawerTitle className="text-lg font-semibold">사용량 확인</DrawerTitle>
        </DrawerHeader>
        <fieldset disabled={saving || uncertain} className="min-h-0 min-w-0 w-full overflow-y-auto px-4 py-4">
          {ingredients.length === 0 ? <p className="py-6 text-base text-muted-foreground">차감할 재료 없음</p> : (
            <ul className="divide-y divide-border">
              {ingredients.map((item) => (
                <li key={item.ingredientId} className="flex min-w-0 items-center justify-between gap-4 py-3">
                  {item.mode === "quantity" ? (
                    <>
                      <label htmlFor={`used-${item.ingredientId}`} className="min-w-0 flex-1 break-words text-base font-medium">{item.name}</label>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <div className="flex items-center gap-2">
                        <input
                          id={`used-${item.ingredientId}`}
                          type="number"
                          min="0"
                          step="any"
                          inputMode="decimal"
                          value={amounts[item.ingredientId] ?? ""}
                          onChange={(event) => {
                            setAmounts((current) => ({ ...current, [item.ingredientId]: event.target.value }));
                            setFieldErrors((current) => ({ ...current, [item.ingredientId]: "" }));
                          }}
                          onBlur={(event) => setFieldErrors((current) => ({ ...current, [item.ingredientId]: validateAmount(event.target.value) ?? "" }))}
                          aria-invalid={Boolean(fieldErrors[item.ingredientId])}
                          aria-describedby={fieldErrors[item.ingredientId] ? `used-error-${item.ingredientId}` : undefined}
                          className="h-11 w-20 rounded-md border border-input bg-background px-2 text-right text-base tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                        <span className="w-6 text-base">{item.unit}</span>
                        </div>
                        {fieldErrors[item.ingredientId] && <span id={`used-error-${item.ingredientId}`} className="text-sm text-destructive">{fieldErrors[item.ingredientId]}</span>}
                      </div>
                    </>
                  ) : (
                    <label className="flex min-h-11 w-full items-center justify-between gap-4 text-base font-medium">
                      <span className="min-w-0 break-words">{item.name}</span>
                      <span className="flex shrink-0 items-center gap-2">
                        <input
                          type="checkbox"
                          checked={finished[item.ingredientId] ?? false}
                          onChange={(event) => {
                            setFinished((current) => ({ ...current, [item.ingredientId]: event.target.checked }));
                          }}
                          className="size-5 accent-primary"
                        />
                        다 썼어요
                      </span>
                    </label>
                  )}
                </li>
              ))}
            </ul>
          )}
        </fieldset>
        <div className="border-t border-border px-4 pt-4 pb-[calc(env(safe-area-inset-bottom)+16px)]">
          {error && <p role="alert" className="mb-3 text-sm text-destructive">{error}</p>}
          <button type="button" disabled={saving} onClick={submit} className="min-h-11 w-full rounded-lg bg-primary px-4 font-semibold text-primary-foreground active:opacity-80 disabled:opacity-50">
            {saving ? "저장 중" : uncertain ? "같은 요청 다시 확인" : "완료"}
          </button>
          {uncertain && <button type="button" disabled={saving} onClick={() => setOpen(false)} className="mt-2 min-h-11 w-full text-base font-medium text-muted-foreground">닫기</button>}
        </div>
      </DrawerContent>
    </Drawer>
  );
}
