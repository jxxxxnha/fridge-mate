import { hasSameGroups, isSameGroup, type ExcludedGroupRow } from "@/lib/excluded-groups";

type Picked = readonly { id: number }[];

/** 온보딩에서 고른 것을 저장할 모양으로 바꾼다. shown은 처음에 골라진 채로 보여 준 것이다 */
export function toSelection({ owned, staples, excluded, shown }: {
  owned: Picked;
  staples: ReadonlySet<number>;
  excluded: { items: Picked; groups: readonly ExcludedGroupRow[] };
  shown: { stapleIds: readonly number[]; excludedIds: readonly number[]; groups: readonly ExcludedGroupRow[] };
}) {
  const ingredientIds = owned.map(({ id }) => id);
  const stapleIds = [...staples];
  const excludedIds = excluded.items.map(({ id }) => id);
  // 보여 준 것 가운데 빠진 것만 사용자가 뺀 것이다
  const removedStapleIds = shown.stapleIds.filter((id) => !staples.has(id));
  const removedExcludedIds = shown.excludedIds.filter((id) => !excludedIds.includes(id));
  // 그대로 둔 묶음은 보내지 않는다. 온보딩을 열어 둔 사이 다른 기기에서 묶음의 재료를 다시 켰으면 그것을 덮어쓰기 때문이다
  const excludedGroups = excluded.groups.filter((row) => !shown.groups.some((other) => isSameGroup(row, other)));
  const removedGroupKeys = shown.groups
    .map((row) => row.group_key)
    .filter((key) => !excluded.groups.some((row) => row.group_key === key));
  return {
    ingredientIds,
    stapleIds,
    excludedIds,
    removedStapleIds,
    removedExcludedIds,
    excludedGroups,
    removedGroupKeys,
    /** 처음 보여 준 것과 달라졌는지. 그대로면 이미 저장돼 있어서 건너뛸 때 저장할 것이 없다 */
    isChanged:
      ingredientIds.length > 0 ||
      removedStapleIds.length > 0 ||
      removedExcludedIds.length > 0 ||
      stapleIds.some((id) => !shown.stapleIds.includes(id)) ||
      excludedIds.some((id) => !shown.excludedIds.includes(id)) ||
      !hasSameGroups(excluded.groups, shown.groups),
  };
}
