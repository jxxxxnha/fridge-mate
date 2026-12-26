"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BackButton } from "@/components/back-button";
import { canGoBackInApp } from "@/components/history-tracker";
import { EXCLUDED_HINT, ExcludedPicker } from "@/components/ingredient/excluded-picker";
import type { DictionaryAlias, SelectedIngredient } from "@/components/ingredient/ingredient-search";
import { STAPLE_HINT, StapleChecklist } from "@/components/ingredient/staple-checklist";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerTitle } from "@/components/ui/drawer";
import { saveIngredientPrefs, type SaveResult } from "./actions";

type Props = {
  /** 사전에서 기본 양념으로 표시한 재료 (물 제외). 체크 목록 */
  seasonings: readonly SelectedIngredient[];
  /** 제외 재료로 고를 수 있는 사전 전체 (물 제외) */
  ingredients: readonly SelectedIngredient[];
  aliases: readonly DictionaryAlias[];
  /** 지금 저장돼 있는 설정 */
  savedStapleIds: readonly number[];
  savedExcluded: readonly SelectedIngredient[];
};

type SaveError = Extract<SaveResult, { status: "error" }>;

// Next.js는 떠난 화면을 숨겨 두었다가 다시 보여 준다 (Activity). 저장하지 않고 나간 것이 저장된 것처럼 남지 않게,
// 마이페이지에서 새로 들어올 때마다 저장된 설정에서 다시 시작한다
export function IngredientSettings(props: Props) {
  const { bfcacheId } = useRouter();
  return <SettingsForm key={bfcacheId} {...props} />;
}

function SettingsForm({ seasonings, ingredients, aliases, savedStapleIds, savedExcluded }: Props) {
  const router = useRouter();
  const [staples, setStaples] = useState<ReadonlySet<number>>(() => new Set(savedStapleIds));
  const [excluded, setExcluded] = useState(savedExcluded);
  const [saving, startSaving] = useTransition();
  const [saveError, setSaveError] = useState<SaveError | null>(null);
  /** 저장하지 않고 나가려 할 때 묻는 창 */
  const [asking, setAsking] = useState(false);

  // 고쳤다가 원래대로 돌려놓으면 바뀐 것이 없다
  const changed =
    !hasSameIds(staples, savedStapleIds) ||
    !hasSameIds(
      new Set(excluded.map((item) => item.id)),
      savedExcluded.map((item) => item.id),
    );

  // 묻는 창을 둔 채 휴대폰의 뒤로 가기로 나가도 다른 화면 위에 창이 남지 않게 닫는다
  useEffect(() => () => setAsking(false), []);

  function leave() {
    setAsking(false);
    if (canGoBackInApp()) router.back();
    else router.replace("/my");
  }

  function save() {
    if (saving) return;
    if (!changed) {
      leave();
      return;
    }
    setSaveError(null);
    startSaving(async () => {
      try {
        const result = await saveIngredientPrefs(
          [...staples],
          excluded.map((item) => item.id),
        );
        if (result.status === "error") setSaveError(result);
        else leave();
      } catch (error) {
        // 서버에 닿지 못함 (인터넷 끊김 등). 고른 것은 그대로 둔다
        console.error("재료 설정: 저장 요청 실패", error);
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

  const errorLine = saveError && (
    <div className="flex items-center justify-between gap-3">
      <p role="alert" className="text-base text-destructive">
        {saveError.message}
      </p>
      {saveError.needsLogin && (
        <Link
          href={`/login?${new URLSearchParams({ next: "/my/ingredients" })}`}
          className="flex h-11 shrink-0 items-center rounded-lg border border-border px-4 text-base active:bg-muted"
        >
          로그인
        </Link>
      )}
    </div>
  );

  return (
    <div className="flex flex-1 flex-col">
      <header className="flex h-14 items-center gap-1 px-2">
        <BackButton
          fallback="/my"
          beforeBack={() => {
            // 저장하는 중이면 끝난 뒤 저절로 나간다
            if (saving) return false;
            if (changed) setAsking(true);
            return !changed;
          }}
        />
        <h1 className="text-lg font-semibold">재료 설정</h1>
      </header>

      <div className="flex flex-1 flex-col gap-8 px-4 pt-2 pb-8">
        <section aria-labelledby="settings-staples" className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 id="settings-staples" className="text-lg font-semibold">
              보유 양념
            </h2>
            <p className="text-sm text-muted-foreground">{STAPLE_HINT}</p>
          </div>
          <StapleChecklist
            label="보유 양념"
            seasonings={seasonings}
            checked={staples}
            onToggle={toggleStaple}
            disabled={saving}
          />
        </section>

        <section aria-labelledby="settings-excluded" className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 id="settings-excluded" className="text-lg font-semibold">
              제외 재료
            </h2>
            <p className="text-sm text-muted-foreground">{EXCLUDED_HINT}</p>
          </div>
          <ExcludedPicker
            ingredients={ingredients}
            aliases={aliases}
            excluded={excluded}
            onChange={setExcluded}
            disabled={saving}
          />
        </section>
      </div>

      {/* 주 버튼은 하나, 하단 고정. 홈 바에 가리지 않게 여백은 화면 틀(no-tabs layout)이 둔다 */}
      <div className="sticky bottom-0 flex flex-col gap-2 border-t border-border bg-background px-4 py-3">
        {!asking && errorLine}
        <Button type="button" onClick={save} disabled={saving} className="h-12 text-base">
          {saving ? "저장 중" : "저장"}
        </Button>
      </div>

      <Drawer open={asking} onOpenChange={setAsking}>
        <DrawerContent className="mx-auto max-w-[480px] pb-[env(safe-area-inset-bottom)]">
          <div className="flex flex-col gap-5 p-4">
            <DrawerTitle className="text-lg font-semibold">저장하지 않은 변경</DrawerTitle>
            <div className="flex flex-col gap-2">
              {errorLine}
              <Button type="button" onClick={save} disabled={saving} className="h-12 text-base">
                {saving ? "저장 중" : "저장"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={leave}
                disabled={saving}
                className="h-12 text-base"
              >
                저장 안 함
              </Button>
            </div>
          </div>
        </DrawerContent>
      </Drawer>
    </div>
  );
}

function hasSameIds(ids: ReadonlySet<number>, saved: readonly number[]): boolean {
  return ids.size === saved.length && saved.every((id) => ids.has(id));
}
