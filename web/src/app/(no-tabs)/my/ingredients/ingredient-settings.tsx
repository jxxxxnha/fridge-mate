"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FlowScreen } from "@/components/flow-screen";
import { EXCLUDED_HINT, ExcludedPicker } from "@/components/ingredient/excluded-picker";
import type { ExcludedSelection } from "@/components/ingredient/excluded-selection";
import { IngredientChecklist, STAPLE_HINT } from "@/components/ingredient/ingredient-checklist";
import type { DictionaryAlias, SelectedIngredient } from "@/components/ingredient/ingredient-search";
import { Button, buttonVariants } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerTitle } from "@/components/ui/drawer";
import { hasSameGroups } from "@/lib/excluded-groups";
import { cn } from "@/lib/utils";
import { saveIngredientPrefs, type SaveResult } from "./actions";
import { useLeaveGuard } from "./use-leave-guard";

type Props = {
  /** 사전에서 기본 양념으로 표시한 재료 (물 제외). 체크 목록 */
  seasonings: readonly SelectedIngredient[];
  /** 제외 재료로 고를 수 있는 사전 전체 (물 제외) */
  ingredients: readonly SelectedIngredient[];
  aliases: readonly DictionaryAlias[];
  /** 지금 저장돼 있는 설정 */
  savedStapleIds: readonly number[];
  savedExcluded: ExcludedSelection;
};

type SaveError = Extract<SaveResult, { status: "error" }>;

// Next.js는 떠난 화면을 숨겨 두었다가 다시 보여 준다 (Activity). 저장하지 않고 나간 것이 저장된 것처럼 남지 않게,
// 마이페이지에서 새로 들어올 때마다 저장된 설정에서 다시 시작한다
export function IngredientSettings(props: Props) {
  const { bfcacheId } = useRouter();
  return <SettingsForm key={bfcacheId} {...props} />;
}

function SettingsForm({ seasonings, ingredients, aliases, savedStapleIds, savedExcluded }: Props) {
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
      new Set(excluded.items.map((item) => item.id)),
      savedExcluded.items.map((item) => item.id),
    ) ||
    !hasSameGroups(excluded.groups, savedExcluded.groups);

  // 휴대폰의 뒤로 가기(버튼, 화면 밀기)도 화면의 뒤로 가기 버튼과 똑같이 묻는다
  const leave = useLeaveGuard({ changed, saving, asking, onAsk: () => setAsking(true) });

  // 묻는 창을 둔 채 나가도 다른 화면 위에 창이 남지 않게 닫는다
  useEffect(() => () => setAsking(false), []);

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
          excluded.items.map((item) => item.id),
          excluded.groups,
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
      <p role="alert" className="text-warn">
        {saveError.message}
      </p>
      {saveError.needsLogin && (
        <Link
          href={`/login?${new URLSearchParams({ next: "/my/ingredients" })}`}
          className={cn(buttonVariants({ variant: "sub", size: "cta" }), "h-11 shrink-0")}
        >
          로그인
        </Link>
      )}
    </div>
  );

  return (
    // 아래 고정 바가 홈 바 자리를 직접 비운다
    <FlowScreen
      title="재료 설정"
      fallback="/my"
      className="pb-0"
      beforeBack={() => {
        // 저장하는 중이면 끝난 뒤 저절로 나간다. 나가는 것은 겹쳐 둔 기록까지 치우는 leave가 한다
        if (saving) return false;
        if (changed) setAsking(true);
        else leave();
        return false;
      }}
    >
      <div className="flex flex-1 flex-col gap-6 px-4 pt-2 pb-8">
        <section aria-labelledby="settings-staples">
          <h2 id="settings-staples" className="font-extrabold">
            보유 양념
          </h2>
          <p className="mt-1 mb-2 text-xs text-ink-sub">{STAPLE_HINT}</p>
          <IngredientChecklist
            label="보유 양념"
            items={seasonings}
            checked={staples}
            onToggle={toggleStaple}
            disabled={saving}
          />
        </section>

        <section aria-labelledby="settings-excluded">
          <h2 id="settings-excluded" className="font-extrabold">
            제외 재료
          </h2>
          <p className="mt-1 mb-2 text-xs text-ink-sub">{EXCLUDED_HINT}</p>
          <ExcludedPicker
            screen="settings"
            ingredients={ingredients}
            aliases={aliases}
            excluded={excluded}
            onChange={setExcluded}
            disabled={saving}
            covered={asking}
          />
        </section>
      </div>

      {/* 주 버튼은 하나, 하단 고정 */}
      <div className="sticky bottom-0 flex flex-col gap-2 border-t border-line-strong bg-background px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)]">
        {!asking && errorLine}
        <Button type="button" variant="main" size="cta" onClick={save} disabled={saving}>
          {saving ? "저장 중" : "저장"}
        </Button>
      </div>

      <Drawer open={asking} onOpenChange={setAsking}>
        <DrawerContent className="mx-auto max-w-[480px] pb-[env(safe-area-inset-bottom)]">
          <div className="flex flex-col gap-5 p-4 text-ink">
            <DrawerTitle className="text-[17px] font-bold">저장하지 않은 변경</DrawerTitle>
            <div className="flex flex-col gap-2">
              {errorLine}
              <Button type="button" variant="main" size="cta" onClick={save} disabled={saving}>
                {saving ? "저장 중" : "저장"}
              </Button>
              <Button type="button" variant="sub" size="cta" onClick={leave} disabled={saving}>
                저장 안 함
              </Button>
            </div>
          </div>
        </DrawerContent>
      </Drawer>
    </FlowScreen>
  );
}

function hasSameIds(ids: ReadonlySet<number>, saved: readonly number[]): boolean {
  return ids.size === saved.length && saved.every((id) => ids.has(id));
}
