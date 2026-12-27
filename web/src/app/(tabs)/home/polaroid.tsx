import { redirect, unstable_rethrow } from "next/navigation";
import type { PlacedMagnet } from "@/lib/daily-magnets";
import {
  getRecipeRecommendations,
  RecommendationUnauthorizedError,
  type DisplayRecommendationResult,
} from "@/lib/recipe-recommendation-data";
import { RecipeLink } from "../recipes/recipe-link";
import { u } from "./door-units";
import { PaperMagnet, PolaroidSheet } from "./paper";
import { PaperFrame } from "./paper-frame";
import { PolaroidPhoto } from "./polaroid-photo";

// 문 오른쪽의 폴라로이드 (DESIGN-4 시안 01). 오늘의 추천 레시피 하나의 사진과 이름을 붙이고, 누르면 레시피 상세로 간다.
// 추천은 추천 목록(RECIPE-3)과 같은 계산이다. 임박 재료가 있으면 그 재료로 거른 추천이고(RECIPE-8, 지난 재료는 거르기에 넣지 않는다),
// 거른 추천이 하나도 없으면 전체 추천을 쓴다. 그 순서에서 사진이 있는 첫 레시피를 고른다.
// 사진 있는 추천이 없거나 추천을 읽지 못하면 폴라로이드를 붙이지 않는다. 문의 소품이라 오류 글자를 따로 띄우지 않는다.
// 추천 계산은 레시피 전체를 읽어서 메모보다 늦게 끝난다. 홈 page.tsx가 이 칸만 따로 Suspense로 감싼다.
export async function Polaroid({ ingredientIds, magnet }: { ingredientIds: number[]; magnet: PlacedMagnet }) {
  let result: DisplayRecommendationResult;
  try {
    result = await getRecipeRecommendations({ ingredientIds });
    if (ingredientIds.length > 0 && result.recipes.length === 0) {
      result = await getRecipeRecommendations();
    }
  } catch (error) {
    // Next.js가 렌더링 중에 던지는 내부 신호는 잡지 않고 그대로 넘긴다
    unstable_rethrow(error);
    // 세션이 취소됐는데 토큰이 남은 경우다 (추천 목록과 같다). 로그인하면 홈으로 돌아온다
    if (error instanceof RecommendationUnauthorizedError) redirect("/login");
    console.error("홈: 추천 조회 실패", error);
    return null;
  }

  const recipe = result.recipes.find((item) => item.image_url);
  if (!recipe?.image_url) return null;

  return (
    // 시안 v7 좌표 왼쪽 212, 위 411, 폭 158, 3° 기울임
    <PaperFrame name="polaroid" left={212} top={411} width={158} tilt={3}>
      {/* 홈에서 누른 것도 추천 목록에서 누른 것으로 센다 (설계 문서 6-6 recipe_clicked의 recommend) */}
      <RecipeLink recipeId={recipe.recipe_id} entry="recommend" className="group relative flex flex-col">
        <PolaroidSheet />
        <PaperMagnet magnet={magnet} />
        <span
          className="relative shrink-0 overflow-hidden bg-door-photo"
          style={{ marginTop: u(12), marginLeft: u(11), width: u(136), height: u(122) }}
        >
          <PolaroidPhoto src={recipe.image_url} />
        </span>
        {/* 이름은 줄이지 않고 줄을 넘긴다. 띄어쓰기에서 먼저 넘기고, 한 낱말이 한 줄보다 길 때만 낱말 안에서 넘긴다.
            줄이 늘면 폴라로이드가 그만큼 아래로 길어진다 (paper-frame.tsx) */}
        <span
          className="font-hand font-normal break-words break-keep"
          style={{ padding: `${u(4)} ${u(8)} ${u(8)} ${u(13)}`, fontSize: u(18), lineHeight: 1.15 }}
        >
          오늘 저녁은
          <span className="block">{recipe.title}</span>
        </span>
      </RecipeLink>
    </PaperFrame>
  );
}
