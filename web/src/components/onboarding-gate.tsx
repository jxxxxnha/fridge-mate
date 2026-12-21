import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { io } from "next/cache";
import { onboardingPath } from "@/lib/safe-next-path";
import { createClient } from "@/lib/supabase/server";

// 온보딩을 마치지 않았으면 온보딩으로 보낸다 (AUTH-3). 홈(첫 화면)과 냉장고의 layout에서 쓴다.
// 로그인할 때만 확인하면, 온보딩 도중 앱을 닫은 사람은 다시 로그인할 때까지(몇 주) 온보딩을 못 본다.
// 그래서 앱을 열 때 보는 화면에서 다시 확인한다. [완료]와 [건너뛰기] 모두 onboarded_at을 채우므로
// 둘 중 하나를 누르면 다시 뜨지 않는다. 다른 탭에서는 확인하지 않는다 (요청마다 DB를 읽지 않으려고).
// layout에서 Suspense 안에 두고, 확인이 끝난 뒤에 화면을 그린다. 같이 그리면 온보딩으로 넘어가기 전에 화면이 잠깐 보인다.
// next는 온보딩을 마친 뒤 돌아올 화면이다
export async function OnboardingGate({ next, children }: { next: string; children: ReactNode }) {
  // 로그인 확인(getClaims)이 안에서 지금 시각을 읽는다 (로그인 만료 확인).
  // 화면을 미리 그릴 때(partialPrefetching)는 로그인 쿠키까지 읽히는데, 그 뒤에 시각을 읽으면 Next.js가 경고를 내고
  // 미리 그리기가 끝나면서 아래 profiles 요청이 끊겨 "온보딩 여부 확인 실패"가 된다.
  // 그래서 실제 요청이 왔을 때만 이 아래를 실행한다 (마이페이지와 같은 처리. Next.js 문서: io, "Synchronous IO after request data")
  await io();
  const supabase = await createClient();

  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  // 로그인하지 않았으면 여기서 할 일이 없다 (로그인 확인은 proxy, AUTH-2)
  if (!userId) return children;

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("onboarded_at")
    .eq("id", userId)
    .maybeSingle();
  // 확인에 실패하면 화면을 막지 않는다. 다음에 열 때 다시 확인한다.
  // 행이 없으면 온보딩 저장이 늘 실패하니 보내지 않는다 (콜백, 온보딩 화면과 같은 기준)
  if (error) {
    console.error("온보딩 여부 확인 실패", next, error);
    return children;
  }
  if (profile && profile.onboarded_at === null) {
    redirect(onboardingPath(next));
  }
  return children;
}
