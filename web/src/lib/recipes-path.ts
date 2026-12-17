type RecipesPathOptions = { ingredientIds?: readonly number[]; from?: "notification" };

/** 추천 목록 주소를 만드는 공통 함수. */
export function recipesPath({ ingredientIds = [], from }: RecipesPathOptions = {}): string {
  // 로그인 복귀 주소는 사전 조회 전이므로 후보를 모두 보존한다. 서버가 유효한 앞 10개를 고른다.
  const ids = [...new Set(ingredientIds.filter((id) => Number.isSafeInteger(id) && id > 0))];
  const params = [];
  if (ids.length > 0) params.push(`ingredients=${ids.join(",")}`);
  if (from) params.push(`from=${from}`);
  return params.length > 0 ? `/recipes?${params.join("&")}` : "/recipes";
}
