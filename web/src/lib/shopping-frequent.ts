// 재료 검색해서 담기(시안 v7 02-5-1)의 "자주 사는 재료".
// 지금까지 등록한 재료를 많이 등록한 순서로 고르고, 모자라면 기본 목록으로 채운다.

type Ingredient = { id: number; name: string; is_basic_seasoning: boolean; is_always_available: boolean };

export function frequentShopping({
  registeredIds,
  ingredients,
  excludedIds,
  defaults,
  count,
}: {
  /** 등록한 재료의 번호. 최근에 등록한 것이 앞이고, 여러 번 등록했으면 여러 번 들어 있다 */
  registeredIds: readonly number[];
  ingredients: readonly Ingredient[];
  excludedIds: readonly number[];
  /** 등록한 재료가 적을 때 채울 재료 이름 */
  defaults: readonly string[];
  count: number;
}): { id: number; name: string }[] {
  const excluded = new Set(excludedIds);
  const usable = ingredients.filter((item) => !item.is_basic_seasoning && !item.is_always_available && !excluded.has(item.id));
  const byId = new Map(usable.map((item) => [item.id, item]));
  const byName = new Map(usable.map((item) => [item.name, item]));

  const times = new Map<number, number>();
  for (const id of registeredIds) times.set(id, (times.get(id) ?? 0) + 1);
  // 횟수가 같으면 Map에 넣은 순서대로, 곧 최근에 등록한 것이 앞이다
  const registered = [...times].sort((a, b) => b[1] - a[1]).flatMap(([id]) => byId.get(id) ?? []);
  const picked = new Map([...registered, ...defaults.flatMap((name) => byName.get(name) ?? [])].map((item) => [item.id, item]));
  return [...picked.values()].slice(0, count).map(({ id, name }) => ({ id, name }));
}
