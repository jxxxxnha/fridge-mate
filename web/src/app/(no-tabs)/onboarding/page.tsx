import { Suspense } from "react";
import { redirect } from "next/navigation";
import { io } from "next/cache";
import { RetryButton } from "@/components/retry-button";
import { sortExcludedGroups } from "@/lib/excluded-groups";
import { getIngredientDictionary } from "@/lib/ingredient-dictionary";
import { onboardingPath, safeNextPath } from "@/lib/safe-next-path";
import { createClient } from "@/lib/supabase/server";
import { OnboardingFlow } from "./onboarding-flow";

// 온보딩 (AUTH-3). 마치지 않은 사람이 로그인하거나 초대 코드를 넣으면 먼저 나온다. 냉장고를 열 때도 여기로 보낸다 (fridge/layout.tsx).
// 건너뛴 사람은 레시피 넘겨 보기로 가고, 거기서 [내 재료로 추천받기]로 다시 올 수 있다.
// 사진 보관 동의(PRIV-2, 아직 동의하지 않았을 때만), 집에 있는 식재료, 집에 있는 기본 양념, 못 먹는 재료 순서다.
// 동의는 누르는 즉시 저장하고, 고른 재료는 마치거나 건너뛸 때 한 번에 저장하고 ?next= 주소로 간다.
// 재료 설정에서 미리 고른 양념과 못 먹는 재료는 골라진 채로 시작한다.
// ?next=는 마친 뒤 갈 화면이다. 없으면 홈으로 간다. 건너뛰면 레시피 넘겨 보기로 간다 (afterSkipPath).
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

  // 로그인 확인(getClaims)이 안에서 지금 시각을 읽어서, 실제 요청이 왔을 때만 아래를 실행한다 (재료 설정과 같은 이유).
  // 링크를 미리 받을 때 읽어 두면, 그 뒤 재료 설정에서 고른 못 먹는 재료가 빠진 채로 열릴 수 있다
  await io();
  const supabase = await createClient();

  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  // 로그인하면 이 화면으로 돌아온다
  if (!userId) redirect(`/login?${new URLSearchParams({ next: onboardingPath(next) })}`);

  // 사전은 수백 개라 모두 받아 화면에서 거른다 (UI-2 재료 검색 부품의 방식)
  const [profile, prefs, groups, { ingredients, aliases }, custom] = await Promise.all([
    supabase.from("profiles").select("onboarded_at, image_consent_at").eq("id", userId).maybeSingle(),
    supabase.from("user_ingredient_prefs").select("ingredient_id, kind").eq("user_id", userId),
    supabase.from("user_excluded_groups").select("group_key, off_ingredient_ids").eq("user_id", userId),
    getIngredientDictionary(supabase),
    // 직접 추가한 재료 (#303). 온보딩 전에도 직접 입력에서 추가할 수 있다. 한 사람이 100개까지라 한 번에 읽는다
    supabase.from("ingredients").select("id").eq("owner_id", userId),
  ]);

  // 이미 마쳤으면 다시 보여 주지 않는다 (주소를 직접 치거나 뒤로 가기로 온 경우)
  if (profile.data?.onboarded_at) redirect(next);

  // profiles 행이 없으면 저장(complete_onboarding)이 늘 실패한다 (P0002). 탭 바가 없는 화면이라 나갈 길도 없으니 보내 버린다.
  // 행은 가입할 때 자동으로 만들고(DB-5), 냉장고도 행이 없으면 여기로 보내지 않아서, 주소를 직접 쳤을 때만 생긴다
  if (!profile.error && !profile.data) redirect(next);

  // 미리 고른 설정을 읽지 못했는데 빈 채로 보여 주면, 이미 고른 못 먹는 재료를 고르지 않은 것으로 알게 된다
  if (profile.error || prefs.error || groups.error || ingredients.error || aliases.error || custom.error) {
    console.error(
      "온보딩: 읽기 실패",
      profile.error ?? prefs.error ?? groups.error ?? ingredients.error ?? aliases.error ?? custom.error,
    );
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
  const seasonings = choosable.filter((item) => item.is_basic_seasoning);
  const saved = (kind: "staple" | "excluded") =>
    new Set(prefs.data.filter((pref) => pref.kind === kind).map((pref) => pref.ingredient_id));
  const savedStaples = saved("staple");
  const savedExcluded = saved("excluded");

  return (
    <OnboardingFlow
      foods={choosable
        .filter((item) => !item.is_basic_seasoning && !customIds.has(item.id))
        .map(({ id, name }) => ({ id, name }))}
      seasonings={seasonings.map(({ id, name }) => ({ id, name }))}
      ingredients={choosable.map(({ id, name }) => ({ id, name }))}
      aliases={aliases.data}
      // 화면에 보이는 것만 넘긴다 (재료 설정과 같다)
      savedStapleIds={seasonings.filter((item) => savedStaples.has(item.id)).map((item) => item.id)}
      savedExcluded={{
        items: choosable.filter((item) => savedExcluded.has(item.id)).map(({ id, name }) => ({ id, name })),
        groups: sortExcludedGroups(groups.data),
      }}
      next={next}
      // 이미 동의했으면(다른 기기에서 동의한 뒤 온보딩을 다시 보는 경우) 동의 단계를 건너뛴다 (PRIV-2)
      askConsent={profile.data?.image_consent_at === null}
    />
  );
}
