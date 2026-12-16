type RecipesPathOptions = { ingredientIds?: readonly number[]; from?: "notification" };

/** 추천 목록 주소를 만드는 공통 함수. */
export function recipesPath({ ingredientIds = [], from }: RecipesPathOptions = {}): string {
  const ids = [...new Set(ingredientIds.filter((id) => Number.isSafeInteger(id) && id > 0))].slice(0, 10);
  const params = [];
  if (ids.length > 0) params.push(`ingredients=${ids.join(",")}`);
  if (from) params.push(`from=${from}`);
  return params.length > 0 ? `/recipes?${params.join("&")}` : "/recipes";
}
