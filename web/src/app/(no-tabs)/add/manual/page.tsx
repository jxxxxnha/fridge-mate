import { Suspense } from "react";
import { BackButton } from "@/components/back-button";
import { getTodayKST } from "@/lib/expiry";
import { createClient } from "@/lib/supabase/server";
import { ManualEntryForm } from "./manual-entry-form";
import { RetryButton } from "@/components/retry-button";

// 직접 입력 화면 (ADD-2). 사전에서 재료를 찾아 하나씩 등록한다.
export default function AddManualPage() {
  return (
    <div className="flex flex-col">
      <header className="flex h-14 items-center gap-1 px-2">
        <BackButton fallback="/add" />
        <h1 className="text-lg font-semibold">직접 입력</h1>
      </header>
      {/* 사전은 요청 때 DB에서 읽으므로 Suspense로 감싼다 (Cache Components). 머리글은 먼저 보인다 */}
      <Suspense fallback={<p className="px-4 text-muted-foreground">불러오는 중</p>}>
        <ManualEntry />
      </Suspense>
    </div>
  );
}

async function ManualEntry() {
  const supabase = await createClient();
  // 사전은 Layer 1 기준 100개 남짓이라 한 번에 받아 화면에서 거른다 (UI-2 재료 검색 부품의 방식)
  const [ingredients, aliases] = await Promise.all([
    supabase
      .from("ingredients")
      .select(
        "id, name, default_unit, storage_type, shelf_life_fridge_days, shelf_life_freezer_days, shelf_life_room_days",
      )
      .order("name"),
    supabase.from("ingredient_aliases").select("ingredient_id, alias"),
  ]);

  if (ingredients.error || aliases.error) {
    console.error("직접 입력: 사전 읽기 실패", ingredients.error ?? aliases.error);
    // 오류는 원인 + 다음 행동 (DESIGN.md 2장)
    return (
      <div className="flex items-center justify-between gap-3 px-4">
        <p role="alert">사전을 불러오지 못함</p>
        <RetryButton />
      </div>
    );
  }

  return (
    <ManualEntryForm
      ingredients={ingredients.data}
      aliases={aliases.data}
      // DB를 읽은 뒤(요청 때)라 여기서 오늘을 계산해도 된다. 서버에서 한 번만 계산해 넘긴다
      today={getTodayKST()}
    />
  );
}
