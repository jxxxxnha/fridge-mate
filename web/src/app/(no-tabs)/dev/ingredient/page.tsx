"use client";

import { useState } from "react";
import { BackButton } from "@/components/back-button";
import { calcExpiryDate } from "@/lib/expiry";
import { IngredientCard } from "@/components/ingredient/ingredient-card";
import {
  IngredientSearch,
  type SelectedIngredient,
} from "@/components/ingredient/ingredient-search";

// UI-2 공통 부품 확인용 화면 (/dev/ingredient). 실제 기능 화면이 아니다.
// 아래 데이터는 모두 견본이다. 재료 이름은 supabase/seed-data/ingredients.csv에서 골랐고,
// 번호와 별명은 견본으로 붙였다. 별명 사전(DATA-4)이 들어오면 DB 데이터로 확인한다.

const TODAY = "2026-12-15";

const SAMPLE_INGREDIENTS = [
  { id: 1, name: "달걀" },
  { id: 2, name: "우유" },
  { id: 3, name: "대파" },
  { id: 4, name: "쪽파" },
  { id: 5, name: "두부" },
  { id: 6, name: "소고기" },
  { id: 7, name: "돼지고기" },
  { id: 8, name: "양파" },
  { id: 9, name: "토마토" },
  { id: 10, name: "방울토마토" },
  { id: 11, name: "간장" },
  { id: 12, name: "햄" },
  { id: 13, name: "치즈" },
];

// 설계 문서 6-1의 예시 (계란 → 달걀, 쇠고기 → 소고기)
const SAMPLE_ALIASES = [
  { ingredient_id: 1, alias: "계란" },
  { ingredient_id: 6, alias: "쇠고기" },
];

// 단위와 기본 소비기한은 supabase/seed-data/ingredients.csv 값 그대로다.
// 추정 날짜는 실제로 "산 날 + 사전 기본값"을 계산한다. 포장지·직접 입력 날짜, 수량, 산 날은 견본 값이다.
const SAMPLE_CARDS = [
  // 포장지 날짜가 이미 지남
  { name: "우유", quantity: 1000, unit: "ml", expiresAt: "2026-12-13", expiresSource: "package" },
  // 냉장 1일 → 어제 사면 오늘까지
  {
    name: "두부", quantity: 300, unit: "g", expiresSource: "estimated",
    expiresAt: calcExpiryDate("2026-12-14", "fridge", { shelf_life_fridge_days: 1, shelf_life_freezer_days: 150, shelf_life_room_days: null }),
  },
  // 냉장 7일 → 12-10에 사면 2일 남음
  {
    name: "대파", quantity: 2, unit: "개", expiresSource: "estimated",
    expiresAt: calcExpiryDate("2026-12-10", "fridge", { shelf_life_fridge_days: 7, shelf_life_freezer_days: 300, shelf_life_room_days: 30 }),
  },
  // 사용자가 직접 넣은 날짜
  { name: "달걀", quantity: 10, unit: "개", expiresAt: "2026-12-25", expiresSource: "user" },
  // 사전에는 실온 값(180일)만 있다 → 냉장에 두면 소비기한 모름
  {
    name: "간장", quantity: 500, unit: "ml", expiresSource: null,
    expiresAt: calcExpiryDate("2026-12-14", "fridge", { shelf_life_fridge_days: null, shelf_life_freezer_days: null, shelf_life_room_days: 180 }),
  },
  // 기한 없음(무기한) → 표기 안 함
  { name: "소금", quantity: 500, unit: "g", expiresAt: null, expiresSource: null, noExpiry: true },
];

export default function IngredientPreviewPage() {
  const [selected, setSelected] = useState<SelectedIngredient | null>(null);

  return (
    <div className="flex flex-col">
      <header className="flex h-14 items-center gap-1 px-2">
        <BackButton />
        <h1 className="text-lg font-semibold">공통 부품 견본</h1>
      </header>

      <div className="flex flex-col gap-8 px-4 pb-8">
        <section className="flex flex-col gap-3">
          <h2 className="font-semibold">재료 카드 (오늘 {TODAY} 기준)</h2>
          <ul className="flex flex-col gap-2">
            {SAMPLE_CARDS.map((card) => (
              <li key={card.name}>
                <IngredientCard {...card} today={TODAY} />
              </li>
            ))}
          </ul>
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="font-semibold">재료 검색</h2>
          <IngredientSearch
            ingredients={SAMPLE_INGREDIENTS}
            aliases={SAMPLE_ALIASES}
            onSelect={setSelected}
          />
          <p className="text-sm text-muted-foreground tabular-nums">
            고른 값: {selected ? `${selected.id} ${selected.name}` : "없음"}
          </p>
        </section>
      </div>
    </div>
  );
}
