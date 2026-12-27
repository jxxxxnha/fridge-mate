import {
  EXCLUDED_GROUPS,
  resolveExcludedIds,
  SEAFOOD_PARTS,
  type ExcludedGroupRow,
} from "@/lib/excluded-groups";

// 못 먹는 재료를 고르는 화면(excluded-picker.tsx)의 계산. 화면 부품이 없는 순수 함수만 둔다.

type Item = { id: number; name: string };

/** 고른 것. 하나씩 고른 재료와 묶음은 저장하는 표가 달라서 따로 든다 */
export type ExcludedSelection = {
  /** 하나씩 고른 재료. 고른 순서대로 */
  items: readonly Item[];
  /** 고른 묶음과 그 묶음에서 끈 재료 */
  groups: readonly ExcludedGroupRow[];
};

/**
 * 묶음을 고른다. 해산물 전체를 고르면 먼저 고른 생선, 조개류 등은 해산물 하나로 합친다.
 * 소분류에서 끈 재료는 해산물에서도 꺼 둔다. 다른 소분류 때문에 빠지고 있던 재료(젓갈 등)는 끄지 않는다
 */
export function pickGroup(
  groups: readonly ExcludedGroupRow[],
  key: string,
  ingredients: readonly Item[],
): ExcludedGroupRow[] {
  if (groups.some((row) => row.group_key === key)) return [...groups];
  if (key !== "seafood") return [...groups, { group_key: key, off_ingredient_ids: [] }];

  const parts = groups.filter(isSeafoodPart);
  const excluded = new Set(resolveExcludedIds([], parts, ingredients));
  const off = new Set(parts.flatMap((row) => row.off_ingredient_ids).filter((id) => !excluded.has(id)));
  return [...groups.filter((row) => !isSeafoodPart(row)), { group_key: key, off_ingredient_ids: [...off] }];
}

export function removeGroup(groups: readonly ExcludedGroupRow[], key: string): ExcludedGroupRow[] {
  return groups.filter((row) => row.group_key !== key);
}

/** 묶음에 든 재료 하나를 켜거나 끈다 */
export function toggleMember(
  groups: readonly ExcludedGroupRow[],
  key: string,
  id: number,
  on: boolean,
): ExcludedGroupRow[] {
  return groups.map((row) => {
    if (row.group_key !== key) return row;
    const off = row.off_ingredient_ids.filter((other) => other !== id);
    return { ...row, off_ingredient_ids: on ? off : [...off, id] };
  });
}

/** 이 묶음에서 껐지만 하나씩 골랐거나 다른 묶음에 들어 있어서 그대로 빠지는 재료 */
export function stillExcluded(
  { items, groups }: ExcludedSelection,
  key: string,
  members: readonly Item[],
): Item[] {
  const row = groups.find((other) => other.group_key === key);
  if (!row) return [];
  const others = new Set(resolveExcludedIds(items.map(({ id }) => id), removeGroup(groups, key), members));
  return members.filter(({ id }) => row.off_ingredient_ids.includes(id) && others.has(id));
}

/** 칩으로 보여 줄 하나씩 고른 재료. 고른 묶음이 이미 빼는 재료는 묶음 칩 하나로 보이고, 묶음을 풀면 다시 나온다 */
export function visibleItems({ items, groups }: ExcludedSelection): Item[] {
  const covered = new Set(resolveExcludedIds([], groups, items));
  return items.filter(({ id }) => !covered.has(id));
}

/** 검색에 나올 묶음. 이미 고른 묶음은 빼고, 해산물 전체를 골랐으면 소분류도 뺀다 */
export function searchableGroups(groups: readonly ExcludedGroupRow[]) {
  const picked = new Set(groups.map((row) => row.group_key));
  return EXCLUDED_GROUPS.filter(
    ({ key }) => !picked.has(key) && !(picked.has("seafood") && SEAFOOD_PARTS.includes(key)),
  );
}

export function isSeafoodPart(row: ExcludedGroupRow): boolean {
  return SEAFOOD_PARTS.some((key) => key === row.group_key);
}
