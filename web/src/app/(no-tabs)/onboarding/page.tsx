import { Suspense } from "react";
import { redirect } from "next/navigation";
import { RetryButton } from "@/components/retry-button";
import { createClient } from "@/lib/supabase/server";
import { OnboardingFlow } from "./onboarding-flow";

// 온보딩 (AUTH-3). 처음 로그인했을 때만 보인다 (auth/callback이 보낸다).
// 1단계 집에 있는 기본 양념, 2단계 못 먹는 재료. 마치거나 건너뛰면 한 번에 저장하고 냉장고로 간다.
export default function OnboardingPage() {
  return (
    // 사전과 온보딩 여부는 요청 때 DB에서 읽으므로 Suspense로 감싼다 (Cache Components)
    <Suspense fallback={<p className="p-4 text-muted-foreground">불러오는 중</p>}>
      <Onboarding />
    </Suspense>
  );
}

// 물은 기본 양념이지만 누구나 집에 있다고 보므로 체크 목록에 넣지 않는다 (설계 문서 4장 레시피 추천 2번).
// 못 먹는 재료로 고를 일도 없어서 검색에서도 뺀다.
// 이름으로 찾는 것은 추천(recipe-recommendation-data.ts)과 같은 임시 방법이다. 물을 알아보는 방법이 정해지면(#104) 함께 바꾼다
const WATER_NAME = "물";

async function Onboarding() {
  const supabase = await createClient();

  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) redirect("/login?next=/onboarding");

  // 사전은 Layer 1 기준 100개 남짓이라 한 번에 받아 화면에서 거른다 (UI-2 재료 검색 부품의 방식)
  const [profile, ingredients, aliases] = await Promise.all([
    supabase.from("profiles").select("onboarded_at").eq("id", userId).maybeSingle(),
    supabase.from("ingredients").select("id, name, is_basic_seasoning").order("name"),
    supabase.from("ingredient_aliases").select("ingredient_id, alias"),
  ]);

  // 이미 마쳤으면 다시 보여 주지 않는다 (주소를 직접 치거나 뒤로 가기로 온 경우)
  if (profile.data?.onboarded_at) redirect("/fridge");

  if (profile.error || ingredients.error || aliases.error) {
    console.error("온보딩: 읽기 실패", profile.error ?? ingredients.error ?? aliases.error);
    // 오류는 원인 + 다음 행동 (DESIGN.md 2장)
    return (
      <div className="flex items-center justify-between gap-3 p-4">
        <p role="alert">사전을 불러오지 못함</p>
        <RetryButton />
      </div>
    );
  }

  const choosable = ingredients.data.filter((item) => item.name !== WATER_NAME);

  return (
    <OnboardingFlow
      seasonings={choosable
        .filter((item) => item.is_basic_seasoning)
        .map(({ id, name }) => ({ id, name }))}
      ingredients={choosable.map(({ id, name }) => ({ id, name }))}
      aliases={aliases.data}
    />
  );
}
