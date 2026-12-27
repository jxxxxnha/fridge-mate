import { Suspense } from "react";
import { redirect } from "next/navigation";
import { RetryButton } from "@/components/retry-button";
import { getIngredientDictionary } from "@/lib/ingredient-dictionary";
import { safeNextPath } from "@/lib/safe-next-path";
import { createClient } from "@/lib/supabase/server";
import { OnboardingFlow } from "./onboarding-flow";

// 온보딩 (AUTH-3). 마치거나 건너뛸 때까지 보인다. 로그인할 때(auth/callback)와 냉장고를 열 때(fridge/layout.tsx) 여기로 보낸다.
// 사진 보관 동의(PRIV-2, 아직 동의하지 않았을 때만), 집에 있는 식재료, 집에 있는 기본 양념, 못 먹는 재료 순서다.
// 동의는 누르는 즉시 저장하고, 고른 재료는 마치거나 건너뛸 때 한 번에 저장하고 ?next= 주소로 간다.
// ?next=는 로그인 전에 가려던 화면이다 (공유받은 레시피 등). 없으면 냉장고로 간다.
export default function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  return (
    // 사전과 온보딩 여부, 주소의 ?next=는 요청 때 읽으므로 Suspense로 감싼다 (Cache Components)
    <Suspense fallback={<p className="flex-1 bg-screen p-4 text-ink-sub">불러오는 중</p>}>
      <Onboarding searchParams={searchParams} />
    </Suspense>
  );
}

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

  // 사전은 수백 개라 모두 받아 화면에서 거른다 (UI-2 재료 검색 부품의 방식)
  const [profile, { ingredients, aliases }, custom] = await Promise.all([
    supabase.from("profiles").select("onboarded_at, image_consent_at").eq("id", userId).maybeSingle(),
    getIngredientDictionary(supabase),
    // 직접 추가한 재료 (#303). 온보딩 전에도 직접 입력에서 추가할 수 있다. 한 사람이 100개까지라 한 번에 읽는다
    supabase.from("ingredients").select("id").eq("owner_id", userId),
  ]);

  // 이미 마쳤으면 다시 보여 주지 않는다 (주소를 직접 치거나 뒤로 가기로 온 경우)
  if (profile.data?.onboarded_at) redirect(next);

  // profiles 행이 없으면 저장(complete_onboarding)이 늘 실패한다 (P0002). 탭 바가 없는 화면이라 나갈 길도 없으니 보내 버린다.
  // 행은 가입할 때 자동으로 만들고(DB-5), 콜백도 행이 없으면 여기로 보내지 않아서, 주소를 직접 쳤을 때만 생긴다
  if (!profile.error && !profile.data) redirect(next);

  if (profile.error || ingredients.error || aliases.error || custom.error) {
    console.error("온보딩: 읽기 실패", profile.error ?? ingredients.error ?? aliases.error ?? custom.error);
    // 오류는 원인 + 다음 행동 (DESIGN.md 2장)
    return (
      <div className="flex-1 bg-screen p-4 text-ink">
        <div className="flex items-center justify-between gap-3">
          <p role="alert">사전을 불러오지 못함</p>
          <RetryButton />
        </div>
      </div>
    );
  }

  // 항상 있는 재료(물)는 모든 단계에서 뺀다.
  const choosable = ingredients.data.filter((item) => !item.is_always_available);
  // 집에 있는 식재료에서는 다음 단계에서 고르는 기본 양념과 직접 추가한 재료도 뺀다. DB 함수가 같은 기준으로 거절한다
  const customIds = new Set(custom.data.map((item) => item.id));

  return (
    <OnboardingFlow
      foods={choosable
        .filter((item) => !item.is_basic_seasoning && !customIds.has(item.id))
        .map(({ id, name }) => ({ id, name }))}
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
