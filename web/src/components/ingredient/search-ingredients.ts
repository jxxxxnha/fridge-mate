/** 식재료 사전(ingredients) 행. DB 행을 그대로 넘겨도 된다 */
export type DictionaryIngredient = { id: number; name: string };
/** 별명 사전(ingredient_aliases) 행. DB 행을 그대로 넘겨도 된다 */
export type DictionaryAlias = { ingredient_id: number; alias: string };

export type SearchResult = {
  id: number;
  name: string;
  /** 별명으로 찾았으면 그 별명 ("계란 → 달걀"의 계란) */
  matchedAlias: string | null;
};

const MAX_RESULTS = 20;

/**
 * 부분 일치 검색. 재료 하나당 결과 하나.
 * 순서: 표준 이름이 검색어로 시작 → 표준 이름에 포함 → 별명에서 찾음.
 */
export function searchIngredients(
  query: string,
  ingredients: readonly DictionaryIngredient[],
  aliases: readonly DictionaryAlias[],
  /** 돌려줄 최대 개수. 레시피 검색은 찾은 재료를 모두 써서 제한을 두지 않는다 */
  limit: number = MAX_RESULTS,
): SearchResult[] {
  const q = normalizeSearchText(query);
  if (q === "") return [];

  const startsWith: SearchResult[] = [];
  const includes: SearchResult[] = [];
  const found = new Set<number>();

  for (const ing of ingredients) {
    const name = normalizeSearchText(ing.name);
    if (!name.includes(q)) continue;
    const result = { id: ing.id, name: ing.name, matchedAlias: null };
    (name.startsWith(q) ? startsWith : includes).push(result);
    found.add(ing.id);
  }

  const byId = new Map(ingredients.map((ing) => [ing.id, ing]));
  const byAlias: SearchResult[] = [];
  for (const a of aliases) {
    if (found.has(a.ingredient_id) || !normalizeSearchText(a.alias).includes(q)) continue;
    const ing = byId.get(a.ingredient_id);
    if (!ing) continue; // 사전에 없는 번호를 가리키는 별명은 건너뛴다
    byAlias.push({ id: ing.id, name: ing.name, matchedAlias: a.alias });
    found.add(ing.id);
  }

  return [...startsWith, ...includes, ...byAlias].slice(0, limit);
}

/** 이름에 검색어가 든 묶음. 띄어쓰기는 재료 검색처럼 무시한다 */
export function searchGroups<Group extends { name: string }>(query: string, groups: readonly Group[]): Group[] {
  const q = normalizeSearchText(query);
  return q === "" ? [] : groups.filter((group) => normalizeSearchText(group.name).includes(q));
}

/** 검색어와 똑같은 이름이나 별명이 있는지. 있으면 재료를 새로 추가하지 않고 그 재료를 고른다 (#303) */
export function hasSameName(
  query: string,
  ingredients: readonly DictionaryIngredient[],
  aliases: readonly DictionaryAlias[],
): boolean {
  const q = normalizeSearchText(query);
  return (
    ingredients.some((ing) => normalizeSearchText(ing.name) === q) ||
    aliases.some((a) => normalizeSearchText(a.alias) === q)
  );
}

// 띄어쓰기와 영문 대소문자는 무시한다 ("방울 토마토" = "방울토마토").
// 냉장고 목록 검색(FRIDGE-4)도 같은 규칙을 쓴다
export function normalizeSearchText(text: string): string {
  return text.replace(/\s+/g, "").toLowerCase();
}
