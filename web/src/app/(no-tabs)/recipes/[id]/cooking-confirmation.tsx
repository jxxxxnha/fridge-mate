"use client";

import { useState } from "react";
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle, DrawerTrigger } from "@/components/ui/drawer";
import type { CookingIngredient } from "@/lib/recipe-detail-data";

type Props = { ingredients: CookingIngredient[] };

export function CookingConfirmation({ ingredients }: Props) {
  const [amounts, setAmounts] = useState<Record<number, string>>(() =>
    Object.fromEntries(ingredients.map((item) => [item.ingredientId, item.quantity == null ? "" : String(Math.round(item.quantity * 100) / 100)])),
  );
  const [finished, setFinished] = useState<Record<number, boolean>>({});

  return (
    <Drawer>
      <DrawerTrigger className="mx-auto block min-h-11 w-full max-w-2xl rounded-lg bg-primary px-4 font-semibold text-primary-foreground active:opacity-80">
        요리 완료
      </DrawerTrigger>
      <DrawerContent>
        <DrawerHeader className="text-left">
          <DrawerTitle className="text-lg font-semibold">사용량 확인</DrawerTitle>
        </DrawerHeader>
        <div className="min-h-0 overflow-y-auto px-4 py-4">
          {ingredients.length === 0 ? <p className="py-6 text-base text-muted-foreground">차감할 재료 없음</p> : (
            <ul className="divide-y divide-border">
              {ingredients.map((item) => (
                <li key={item.ingredientId} className="flex min-w-0 items-center justify-between gap-4 py-3">
                  {item.mode === "quantity" ? (
                    <>
                      <label htmlFor={`used-${item.ingredientId}`} className="min-w-0 flex-1 break-words text-base font-medium">{item.name}</label>
                      <div className="flex shrink-0 items-center gap-2">
                        <input
                          id={`used-${item.ingredientId}`}
                          type="number"
                          min="0"
                          step="any"
                          inputMode="decimal"
                          value={amounts[item.ingredientId] ?? ""}
                          onChange={(event) => setAmounts((current) => ({ ...current, [item.ingredientId]: event.target.value }))}
                          className="h-11 w-20 rounded-md border border-input bg-background px-2 text-right text-base tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                        <span className="w-6 text-base">{item.unit}</span>
                      </div>
                    </>
                  ) : (
                    <label className="flex min-h-11 w-full items-center justify-between gap-4 text-base font-medium">
                      <span className="min-w-0 break-words">{item.name}</span>
                      <span className="flex shrink-0 items-center gap-2">
                        <input
                          type="checkbox"
                          checked={finished[item.ingredientId] ?? false}
                          onChange={(event) => setFinished((current) => ({ ...current, [item.ingredientId]: event.target.checked }))}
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
        </div>
        <div className="border-t border-border px-4 pt-4 pb-[calc(env(safe-area-inset-bottom)+16px)]">
          <button type="button" disabled className="min-h-11 w-full rounded-lg bg-muted px-4 font-semibold text-muted-foreground">
            완료
          </button>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
