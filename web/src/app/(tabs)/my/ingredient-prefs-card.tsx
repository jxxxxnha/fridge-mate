import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { formatHiddenCount, type PrefChips } from "@/lib/ingredient-prefs-card";
import { cn } from "@/lib/utils";
import { getIngredientPrefs } from "./my-data";

// 재료 설정 카드 (시안 04 v7). 온보딩과 재료 설정(MY-3)에서 고른 보유 양념과 제외 재료를 보여 준다.
// [편집]은 재료 설정 화면으로 간다. 그래서 메뉴의 "재료 설정" 줄은 뺐다.

const CARD = "mt-1 rounded-sm border border-line bg-card px-4 py-3.5";
const HEADING_ID = "ingredient-prefs";

export async function IngredientPrefsCard() {
  const prefs = await getIngredientPrefs();
  // 로그인 정보가 없거나 못 읽으면 카드를 뺀다. 못 읽은 오류는 my-data.ts가 남긴다
  if (!prefs) return null;

  return (
    <section aria-labelledby={HEADING_ID} className={cn(CARD, "flex flex-col gap-3")}>
      <div className="flex items-center justify-between gap-3">
        <h2 id={HEADING_ID} className="text-[17px] font-extrabold">
          재료 설정
        </h2>
        {/* 시안은 높이 32px이지만 누르는 곳은 44px로 키운다 (DESIGN.md 5장 2번). 보이는 자리는 시안과 같게 위아래로 당긴다 */}
        <Link
          href="/my/ingredients"
          aria-label="재료 설정 편집"
          className="-my-1.5 -mr-2 flex h-11 shrink-0 items-center gap-0.5 rounded-sm px-2 text-[13px] font-semibold text-ink-sub active:bg-ink/5"
        >
          편집
          <ChevronRight aria-hidden className="size-4" strokeWidth={2} />
        </Link>
      </div>
      <PrefGroup label="보유 양념" chips={prefs.staples} />
      <div aria-hidden className="h-px bg-line" />
      <PrefGroup label="제외 재료" chips={prefs.excluded} />
    </section>
  );
}

// 묶음 하나. 칩은 줄을 넘겨 늘어나고, 긴 이름도 자르지 않는다. 고른 것이 없으면 "없음"
function PrefGroup({ label, chips }: { label: string; chips: PrefChips }) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-xs font-semibold text-ink-sub">{label}</h3>
      {chips.shown.length === 0 ? (
        <p className="flex min-h-7 items-center text-[13px] text-ink-sub">없음</p>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {chips.shown.map((chip) => (
            <li
              key={chip.id}
              className="flex min-h-7 items-center rounded-sm border border-chip-line bg-chip px-2.5 text-[13px] font-medium break-keep"
            >
              {chip.name}
            </li>
          ))}
          {chips.hidden > 0 && (
            <li className="flex min-h-7 items-center px-0.5 text-[13px] font-semibold text-ink-sub">
              {formatHiddenCount(chips.hidden)}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

// 불러오는 동안의 자리. 칩이 한 줄씩일 때의 높이다:
// 위아래 여백 28 + 테두리 2 + 제목 줄 32 + 간격 12×3 + 묶음 (이름 16 + 간격 8 + 칩 28)×2 + 구분선 1 = 203
export function IngredientPrefsFallback() {
  return <div aria-hidden className={cn(CARD, "h-50.75")} />;
}
