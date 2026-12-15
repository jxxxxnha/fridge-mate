import { Suspense } from "react";
import { redirect } from "next/navigation";
import { RetryButton } from "@/components/retry-button";
import { safeNextPath } from "@/lib/safe-next-path";
import { createClient } from "@/lib/supabase/server";
import { OnboardingFlow } from "./onboarding-flow";

// 온보딩 (AUTH-3). 마치거나 건너뛸 때까지 보인다. 로그인할 때(auth/callback)와 냉장고를 열 때(fridge/layout.tsx) 여기로 보낸다.
// 사진 보관 동의(PRIV-2, 아직 동의하지 않았을 때만), 집에 있는 기본 양념, 못 먹는 재료 순서다.
// 동의는 누르는 즉시 저장하고, 양념과 못 먹는 재료는 마치거나 건너뛸 때 한 번에 저장하고 ?next= 주소로 간다.
// ?next=는 로그인 전에 가려던 화면이다 (공유받은 레시피 등). 없으면 냉장고로 간다.
export default function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  return (
    // 사전과 온보딩 여부, 주소의 ?next=는 요청 때 읽으므로 Suspense로 감싼다 (Cache Components)
    <Suspense fallback={<p className="p-4 text-muted-foreground">불러오는 중</p>}>
      <Onboarding searchParams={searchParams} />
    </Suspense>
  );
}

// 물은 기본 양념이지만 누구나 집에 있다고 보므로 체크 목록에 넣지 않는다 (설계 문서 4장 레시피 추천 2번).
// 못 먹는 재료로 고를 일도 없어서 검색에서도 뺀다.
// 이름으로 찾는 것은 추천(recipe-recommendation-data.ts)과 같은 임시 방법이다. 물을 알아보는 방법이 정해지면(#104) 함께 바꾼다
const WATER_NAME = "물";

async function Onboarding({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const nextParam = (await searchParams).next;
  const next = safeNextPath(typeof nextParam === "string" ? nextParam : null);

  const supabase = await createClient();

  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  // 로그인하면 콜백이 온보딩 여부를 다시 보고 여기로 보낸다
  if (!userId) redirect(`/login?${new URLSearchParams({ next })}`);

  // 사전은 Layer 1 기준 100개 남짓이라 한 번에 받아 화면에서 거른다 (UI-2 재료 검색 부품의 방식)
  const [profile, ingredients, aliases] = await Promise.all([
    supabase.from("profiles").select("onboarded_at, image_consent_at").eq("id", userId).maybeSingle(),
    supabase.from("ingredients").select("id, name, is_basic_seasoning").order("name"),
    supabase.from("ingredient_aliases").select("ingredient_id, alias"),
  ]);

  // 이미 마쳤으면 다시 보여 주지 않는다 (주소를 직접 치거나 뒤로 가기로 온 경우)
  if (profile.data?.onboarded_at) redirect(next);

  // profiles 행이 없으면 저장(complete_onboarding)이 늘 실패한다 (P0002). 탭 바가 없는 화면이라 나갈 길도 없으니 보내 버린다.
  // 행은 가입할 때 자동으로 만들고(DB-5), 콜백도 행이 없으면 여기로 보내지 않아서, 주소를 직접 쳤을 때만 생긴다
  if (!profile.error && !profile.data) redirect(next);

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
      next={next}
      // 이미 동의했으면(다른 기기에서 동의한 뒤 온보딩을 다시 보는 경우) 동의 단계를 건너뛴다 (PRIV-2)
      askConsent={profile.data?.image_consent_at === null}
    />
  );
}
