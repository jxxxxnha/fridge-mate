// 장보기 화면(02-5, 02-5-1, 02-6)의 주소. 어디서 들어왔는지(from)를 주소에 달고 다닌다.
// 02-6에서 담으면 들어오기 전 화면으로 돌아가야 해서, 검색이나 요리 목록을 다녀와도 이 값을 바꾸지 않는다.

/** 장보기에 들어오는 화면과 그 주소 */
export const SHOPPING_ORIGINS = {
  home: "/home",
  fridge: "/fridge",
  room: "/fridge/room",
  list: "/fridge/list",
} as const;

export type ShoppingOrigin = keyof typeof SHOPPING_ORIGINS;

/** 주소의 from 값. 없거나 모르는 값이면 냉장고 안으로 본다 */
export function toShoppingOrigin(value: unknown): ShoppingOrigin {
  return typeof value === "string" && Object.hasOwn(SHOPPING_ORIGINS, value) ? (value as ShoppingOrigin) : "fridge";
}

/** 02-5 장보기 */
export function shoppingPath(from: ShoppingOrigin): string {
  return `/shopping?from=${from}`;
}

/** 02-5-1 재료 검색해서 담기 */
export function shoppingSearchPath(from: ShoppingOrigin): string {
  return `/shopping/search?from=${from}`;
}

/** 02-6 이 재료를 사면 늘어나는 요리. 주소 경로에 번호를 넣으면 탭 바(tab-bar.tsx)를 미리 그릴 수 없어서 ?id=로 넘긴다 */
export function shoppingRecipesPath(ingredientId: number, from: ShoppingOrigin): string {
  return `/shopping/recipes?id=${ingredientId}&from=${from}`;
}
