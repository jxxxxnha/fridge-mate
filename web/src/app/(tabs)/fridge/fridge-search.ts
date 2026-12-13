import { normalizeSearchText } from "@/components/ingredient/search-ingredients";

/**
 * 냉장고 목록 검색 (FRIDGE-4). 재료 이름이나 별명에 검색어가 들어 있는 재료만 남긴다.
 * "달" → 달걀, "계란" → 달걀(별명). 띄어쓰기와 영문 대소문자는 무시한다 (재료 검색 입력과 같은 규칙).
 * 검색어가 비었으면(띄어쓰기만 있어도) 그대로 돌려준다. 순서는 바꾸지 않는다.
 */
export function filterBySearch<T extends { name: string; aliases: readonly string[] }>(
  items: readonly T[],
  query: string,
): T[] {
  const q = normalizeSearchText(query);
  if (q === "") return [...items];
  return items.filter(
    (item) =>
      normalizeSearchText(item.name).includes(q) ||
      item.aliases.some((alias) => normalizeSearchText(alias).includes(q)),
  );
}

/** 검색어가 있는지. 띄어쓰기만 친 것은 없는 것으로 본다 */
export function hasSearchQuery(query: string): boolean {
  return normalizeSearchText(query) !== "";
}
