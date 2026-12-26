// 사전에 없는 재료를 직접 추가할 때 쓰는 값 (#303). DB를 부르지 않는다.

/** 이름 길이 제한. DB의 add_custom_ingredient와 같은 값이다 (20261227130000_custom_ingredients.sql) */
export const MAX_NAME_LENGTH = 30;

/** 분류 (설계 문서 6-3) */
export const CATEGORY_OPTIONS = [
  ["vegetable", "채소"],
  ["fruit", "과일"],
  ["meat", "육류"],
  ["seafood", "해산물"],
  ["egg_dairy", "달걀·유제품"],
  ["tofu_bean", "두부·콩"],
  ["grain_noodle", "곡물·면"],
  ["sauce", "양념·소스"],
  ["processed", "가공식품"],
  ["beverage", "음료"],
  ["etc", "기타"],
] as const;

/** 기본 단위 (설계 문서 6-2) */
export const DEFAULT_UNITS = ["개", "g", "ml"] as const;

export type CustomIngredientInput = {
  name: string;
  category: string;
  defaultUnit: string;
  storageType: string;
};

/** 서버가 넘긴 사전에 이 화면에서 방금 추가한 재료를 붙인다. 서버가 사전을 다시 넘기면 같은 재료가 두 번 나오지 않는다 */
export function withAdded<T extends { id: number }>(ingredients: readonly T[], added: readonly T[]): T[] {
  const ids = new Set(ingredients.map(({ id }) => id));
  return [...ingredients, ...added.filter(({ id }) => !ids.has(id))];
}

// 눈에 보이지 않거나 빈칸으로 보이는 문자. 한글 채움 문자(U+3164)는 글자로 세어서 따로 막아야 한다
const INVISIBLE = /[\p{Cc}\p{Default_Ignorable_Code_Point}\u2800\ufff9-\ufffb]/u;

/** 이름에 문제가 있으면 화면에 보여 줄 이유, 없으면 null. DB도 같은 것을 다시 본다 */
export function nameProblem(name: string): string | null {
  // DB처럼 자모로 나뉜 한글(맥에서 붙여 넣을 때)을 합치고 빈칸을 줄인 뒤에 본다
  const cleaned = name.normalize("NFC").trim().replace(/\s+/g, " ");
  if ([...cleaned].length > MAX_NAME_LENGTH) return `이름은 ${MAX_NAME_LENGTH}자까지`;
  if (INVISIBLE.test(cleaned)) return "추가할 수 없는 이름";
  return /\p{L}/u.test(cleaned) ? null : "이름에 글자 없음";
}
