import type { ReactNode } from "react";
import { io } from "next/cache";
import { GoTo } from "@/components/go-to";
import { createClient } from "@/lib/supabase/server";

// 온보딩을 마치지 않았으면 다른 화면으로 보낸다 (AUTH-3). 홈(첫 화면)과 냉장고의 layout에서 쓴다.
// 홈은 레시피 넘겨 보기로, 냉장고는 온보딩으로 보낸다.
// 로그인할 때만 확인하면, 앱을 다시 연 사람은 온보딩을 하지 않았는데도 빈 홈을 본다.
// 그래서 앱을 열 때 보는 화면에서 다시 확인한다. [완료]를 누르면 onboarded_at이 채워져서
// 다시 보내지 않는다. [건너뛰기]는 고른 것이 있거나 냉장고에서 왔을 때만 채운다 (onboarding-flow.tsx). 다른 탭에서는 확인하지 않는다 (요청마다 DB를 읽지 않으려고).
// layout에서 Suspense 안에 두고, 확인이 끝난 뒤에 화면을 그린다. 같이 그리면 넘어가기 전에 화면이 잠깐 보인다.
// sendTo는 온보딩을 마치지 않은 사람을 보낼 주소다
export async function OnboardingGate({ sendTo, children }: { sendTo: string; children: ReactNode }) {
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
  // 행이 없으면 온보딩 저장이 늘 실패하니 보내지 않는다 (콜백과 같은 기준)
  if (error) {
    console.error("온보딩 여부 확인 실패", sendTo, error);
    return children;
  }
  if (profile && profile.onboarded_at === null) return <GoTo href={sendTo} />;
  return children;
}
