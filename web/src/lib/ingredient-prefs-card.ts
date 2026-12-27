// 마이페이지 재료 설정 카드 (시안 04 v7). 온보딩과 재료 설정(/my/ingredients, MY-3)에서 고른 보유 양념과 제외 재료를 칩으로 보여 준다.
// DB를 부르지 않는 순수 함수만 둔다. 읽는 곳은 app/(tabs)/my/my-data.ts의 getIngredientPrefs다.

import { getExcludedGroup, groupMembers, sortExcludedGroups, type ExcludedGroupRow } from "@/lib/excluded-groups";

/** 한 묶음에 칩으로 보이는 재료 수. 넘으면 나머지를 "외 N개"로 줄인다 (시안 v7) */
export const PREF_CHIP_LIMIT = 4;

/** 칩 하나. 같은 재료인지는 사전 번호(id)로 가른다 (AGENTS.md: 이름 문자열로 비교하지 않는다). 못 먹는 재료 묶음은 묶음 코드다 */
export type PrefChip = { id: number | string; name: string };

export type PrefChips = {
  /** 칩으로 보일 재료. 이름순. 제외 재료는 고른 묶음이 앞에 온다 */
  shown: PrefChip[];
  /** 칩으로 못 보인 재료 수. 0이면 "외 N개"를 쓰지 않는다 */
  hidden: number;
};

export type IngredientPrefsSummary = { staples: PrefChips; excluded: PrefChips };

/** DB에서 읽은 설정 한 줄 (user_ingredient_prefs + 사전). 사전에서 없어진 재료면 ingredients가 null이다 */
export type PrefRow = {
  kind: string;
  ingredient_id: number;
  ingredients: { name: string; is_basic_seasoning: boolean; is_always_available: boolean } | null;
};

/**
 * 재료 설정 화면과 같은 기준으로 고른다. 항상 있는 재료(물)는 빼고, 보유 양념은 사전에서 기본 양념인 재료만 넣는다.
 * 이름순으로 놓고 앞의 PREF_CHIP_LIMIT개만 칩으로 보인다. 같은 재료(사전 번호)는 한 번만 센다.
 * 제외 재료로 고른 묶음은 묶음 하나를 칩 하나로 세고, 그 묶음이 이미 빼는 재료는 따로 세지 않는다 (재료 설정의 칩과 같다)
 */
export function summarizeIngredientPrefs(
  rows: readonly PrefRow[],
  groupRows: readonly ExcludedGroupRow[],
  ingredients: readonly { id: number; name: string }[],
): IngredientPrefsSummary {
  const staples = new Map<number, string>();
  const excluded = new Map<number, string>();
  for (const row of rows) {
    const ingredient = row.ingredients;
    if (!ingredient || ingredient.is_always_available) continue;
    if (row.kind === "staple" && ingredient.is_basic_seasoning) staples.set(row.ingredient_id, ingredient.name);
    else if (row.kind === "excluded") excluded.set(row.ingredient_id, ingredient.name);
  }
  const groups = sortExcludedGroups(groupRows).flatMap(({ group_key, off_ingredient_ids }) => {
    const group = getExcludedGroup(group_key);
    if (!group) return [];
    const members = groupMembers(group, ingredients);
    const off = new Set(off_ingredient_ids);
    const active = members.filter(({ id }) => !off.has(id));
    if (active.length === 0) return [];
    for (const { id } of active) excluded.delete(id);
    const name = active.length === members.length ? group.name : `${group.name} ${active.length}/${members.length}`;
    return [{ id: group.key, name }];
  });
  return { staples: toChips(toItems(staples)), excluded: toChips([...groups, ...toItems(excluded)]) };
}

/** 칩 뒤의 줄인 수. "외 2개" */
export function formatHiddenCount(hidden: number): string {
  return `외 ${hidden}개`;
}

// 이름이 같으면 번호 순서로 놓아서 늘 같은 순서다
function toItems(items: Map<number, string>): { id: number; name: string }[] {
  return [...items]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, "ko") || a.id - b.id);
}

function toChips(chips: PrefChip[]): PrefChips {
  return { shown: chips.slice(0, PREF_CHIP_LIMIT), hidden: Math.max(0, chips.length - PREF_CHIP_LIMIT) };
}
