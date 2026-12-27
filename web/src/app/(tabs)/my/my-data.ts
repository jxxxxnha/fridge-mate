import "server-only";

import { cache } from "react";
import { io } from "next/cache";
import { firstDayOf, monthOfTimestamp, parseMonthRecords, type MonthRecords } from "@/lib/consumption-calendar";
import { summarizeIngredientPrefs, type IngredientPrefsSummary } from "@/lib/ingredient-prefs-card";
import { getDictionaryIngredients } from "@/lib/ingredient-dictionary";
import { createClient } from "@/lib/supabase/server";

// 마이페이지의 레이아웃(프로필, 냉털 성공, 재료 설정 카드)과 페이지(소비 기록 캘린더)가 같이 읽는 값.
// 처음 열 때는 둘이 한 요청에서 그려져서 cache로 한 번만 읽는다. 달을 넘길 때는 페이지만 다시 그린다.
// 로그인 확인(getClaims)과 DB 조회가 지금 시각을 읽어서, 실제 요청이 왔을 때만 실행되게 io()를 먼저 기다린다 (Next.js 문서: io).
// 캐시하지 않고 요청마다 읽는다. 이 값을 바꾸는 쪽(다 먹음·버림·되돌리기, 요리 완료, 재료 설정 저장)이
// revalidatePath("/my")를 불러 브라우저가 기억해 둔 마이페이지도 버리게 한다.

/** 로그인 토큰의 내용. 로그인 정보가 없으면 null. 프로필과 재료 설정 카드가 같이 써서 한 요청에 한 번만 확인한다 */
const getMyClaims = cache(async () => {
  await io();
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  return claims?.sub ? claims : null;
});

export type MyAccount = {
  /** 가입할 때 카카오·구글이 준 이름 (DB-5). 없거나 공백뿐이면 null */
  nickname: string | null;
  /** "카카오 로그인", "구글 로그인". 모르는 방식이면 null */
  loginLabel: string | null;
  /** 가입한 달 (한국 시간). 캘린더를 이 달보다 앞으로 넘기지 않는다. 읽지 못하면 null */
  firstMonth: string | null;
};

/** 로그인한 사람의 프로필. 로그인 정보가 없으면 null. 프로필을 못 읽어도 화면은 떠야 하니 오류를 내지 않는다 */
export const getMyAccount = cache(async (): Promise<MyAccount | null> => {
  const claims = await getMyClaims();
  if (!claims) return null;
  const supabase = await createClient();

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("nickname, created_at")
    .eq("id", claims.sub)
    .maybeSingle();
  if (error) console.error("마이페이지: 프로필 조회 실패", error);

  return {
    nickname: profile?.nickname?.trim() || null,
    loginLabel: loginLabelOf(claims.app_metadata?.provider),
    firstMonth: monthOfTimestamp(profile?.created_at),
  };
});

/**
 * 한 달치 소비 기록 (DB 함수 consumption_calendar). 본인 기록만 온다.
 * 못 읽거나 모양이 틀리면 null이다. 화면은 그 부분만 숨기고 메뉴와 로그아웃은 그대로 보여 준다
 */
export const getMonthRecords = cache(async (month: string): Promise<MonthRecords | null> => {
  await io();
  const supabase = await createClient();

  const { data, error } = await supabase.rpc("consumption_calendar", { p_month: firstDayOf(month) });
  if (error) {
    console.error("마이페이지: 소비 기록 조회 실패", month, error);
    return null;
  }
  const records = parseMonthRecords(data);
  if (!records) console.error("마이페이지: 소비 기록 모양이 다름", month);
  return records;
});

/**
 * 재료 설정 카드의 보유 양념과 제외 재료 (시안 04 v7). 온보딩 전이면 둘 다 비어 있다.
 * 로그인 정보가 없거나 못 읽으면 null이다. 화면은 카드만 숨긴다 (비어 있는 것처럼 "없음"을 보이지 않는다).
 * 프로필은 기다리지 않는다. 로그인 확인만 같이 쓰고 프로필과 동시에 읽는다
 */
export const getIngredientPrefs = cache(async (): Promise<IngredientPrefsSummary | null> => {
  const claims = await getMyClaims();
  if (!claims) return null;
  const supabase = await createClient();

  const [prefs, groups] = await Promise.all([
    supabase
      .from("user_ingredient_prefs")
      .select("kind, ingredient_id, ingredients(name, is_basic_seasoning, is_always_available)")
      .eq("user_id", claims.sub),
    supabase.from("user_excluded_groups").select("group_key, off_ingredient_ids").eq("user_id", claims.sub),
  ]);
  if (prefs.error || groups.error) {
    console.error("마이페이지: 재료 설정 조회 실패", prefs.error ?? groups.error);
    return null;
  }
  if (groups.data.length === 0) return summarizeIngredientPrefs(prefs.data, [], []);

  const dictionary = await getDictionaryIngredients(supabase);
  if (dictionary.error) {
    console.error("마이페이지: 재료 사전 조회 실패", dictionary.error);
    return null;
  }
  const choosable = dictionary.data.filter((item) => !item.is_always_available);
  return summarizeIngredientPrefs(prefs.data, groups.data, choosable);
});

// 로그인 토큰의 app_metadata.provider는 처음 가입한 방식이다. 우리 앱은 카카오와 구글만 쓴다
function loginLabelOf(provider: unknown): string | null {
  if (provider === "kakao") return "카카오 로그인";
  if (provider === "google") return "구글 로그인";
  return null;
}
