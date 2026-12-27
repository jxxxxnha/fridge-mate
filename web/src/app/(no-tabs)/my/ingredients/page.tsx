import { Suspense } from "react";
import { redirect } from "next/navigation";
import { io } from "next/cache";
import { FlowScreen } from "@/components/flow-screen";
import { RetryButton } from "@/components/retry-button";
import { sortExcludedGroups } from "@/lib/excluded-groups";
import { getIngredientDictionary } from "@/lib/ingredient-dictionary";
import { createClient } from "@/lib/supabase/server";
import { IngredientSettings } from "./ingredient-settings";

// 재료 설정 (MY-3): /my/ingredients. 마이페이지 재료 설정 카드의 [편집]에서 온다.
// 온보딩에서 고른 집에 있는 양념과 못 먹는 재료를 다시 고른다. [저장]을 눌러야 저장된다.
// 온보딩을 하지 않은 사람도 레시피 넘겨 보기의 [못 먹는 재료 고르기]로 와서 고른다. 고른 것은 온보딩에 이미 골라진 채로 나온다.
export default function IngredientSettingsPage() {
  return (
    // 사전과 저장된 설정은 요청 때 DB에서 읽으므로 Suspense로 감싼다 (Cache Components)
    <Suspense
      fallback={
        <FlowScreen title="재료 설정" fallback="/my">
          <p className="px-4 text-ink-sub">불러오는 중</p>
        </FlowScreen>
      }
    >
      <Settings />
    </Suspense>
  );
}

async function Settings() {
  // 로그인 확인(getClaims)이 안에서 지금 시각을 읽어서, 실제 요청이 왔을 때만 아래를 실행한다 (마이페이지 닉네임과 같은 이유)
  await io();
  const supabase = await createClient();

  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  // 로그인하면 이 화면으로 돌아온다 (proxy가 보통 먼저 보낸다)
  if (!userId) redirect(`/login?${new URLSearchParams({ next: "/my/ingredients" })}`);

  const [profile, prefs, groups, { ingredients, aliases }] = await Promise.all([
    supabase.from("profiles").select("id").eq("id", userId).maybeSingle(),
    supabase.from("user_ingredient_prefs").select("ingredient_id, kind").eq("user_id", userId),
    supabase.from("user_excluded_groups").select("group_key, off_ingredient_ids").eq("user_id", userId),
    getIngredientDictionary(supabase),
  ]);

  // profiles 행이 없으면 저장이 늘 실패하니(P0002) 읽기 실패와 같게 본다
  if (profile.error || !profile.data || prefs.error || groups.error || ingredients.error || aliases.error) {
    console.error(
      "재료 설정: 읽기 실패",
      profile.error ??
        prefs.error ??
        groups.error ??
        ingredients.error ??
        aliases.error ??
        "profiles 행 없음",
    );
    return (
      <FlowScreen title="재료 설정" fallback="/my">
        <div className="flex items-center justify-between gap-3 px-4">
          <p role="alert">불러오지 못함</p>
          <RetryButton />
        </div>
      </FlowScreen>
    );
  }

  // 항상 있는 재료(물)는 고르는 목록에서 뺀다 (온보딩과 같다)
  const choosable = ingredients.data.filter((item) => !item.is_always_available);
  const seasonings = choosable.filter((item) => item.is_basic_seasoning);
  const saved = (kind: "staple" | "excluded") =>
    new Set(prefs.data.filter((pref) => pref.kind === kind).map((pref) => pref.ingredient_id));
  const savedStaples = saved("staple");
  const savedExcluded = saved("excluded");

  return (
    <IngredientSettings
      seasonings={seasonings.map(({ id, name }) => ({ id, name }))}
      ingredients={choosable.map(({ id, name }) => ({ id, name }))}
      aliases={aliases.data}
      // 화면에 보이는 것만 넘긴다. 고른 뒤에 사전에서 기본 양념이 아니게 된 재료가 섞이면 저장이 거절된다 (22023)
      savedStapleIds={seasonings.filter((item) => savedStaples.has(item.id)).map((item) => item.id)}
      savedExcluded={{
        items: choosable.filter((item) => savedExcluded.has(item.id)).map(({ id, name }) => ({ id, name })),
        groups: sortExcludedGroups(groups.data),
      }}
    />
  );
}
