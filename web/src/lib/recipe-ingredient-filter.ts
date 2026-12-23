/** 주소에서 사전 번호 후보를 읽는다. 사전 존재 여부와 10개 제한은 사전을 읽은 뒤 적용한다. */
export function parseRecipeIngredientIds(value: string | string[] | null | undefined): number[] {
  const values = Array.isArray(value) ? value : [value];
  const ids: number[] = [];
  const seen = new Set<number>();
  for (const raw of values) {
    if (!raw) continue;
    for (const part of raw.split(",")) {
      if (!/^[1-9]\d*$/.test(part)) continue;
      const id = Number(part);
      if (!Number.isSafeInteger(id) || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}
