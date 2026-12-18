import { Suspense, type ReactNode } from "react";
import { redirect } from "next/navigation";
import { io } from "next/cache";
import { createClient } from "@/lib/supabase/server";

// 냉장고 탭의 틀 (AUTH-3). 온보딩을 마치지 않았으면 온보딩으로 보낸다.
// 로그인할 때만 확인하면, 온보딩 도중 앱을 닫은 사람은 다시 로그인할 때까지(몇 주) 온보딩을 못 본다.
// 그래서 첫 화면인 냉장고를 열 때마다 다시 확인한다. [완료]와 [건너뛰기] 모두 onboarded_at을 채우므로
// 둘 중 하나를 누르면 다시 뜨지 않는다. 다른 탭에서는 확인하지 않는다 (요청마다 DB를 읽지 않으려고).
// page.tsx가 아니라 이 파일에 두는 것은 냉장고 목록 작업(FRIDGE)과 같은 파일을 고치지 않기 위해서다.
export default function FridgeLayout({ children }: LayoutProps<"/fridge">) {
  return (
    // 온보딩 여부를 확인한 뒤에 냉장고를 그린다. 같이 그리면 온보딩으로 넘어가기 전에 냉장고가 잠깐 보인다.
    // 로그인 쿠키로 DB를 읽어서 Suspense로 감싼다 (Cache Components)
    <Suspense fallback={<FridgeShell />}>
      <OnboardingGate>{children}</OnboardingGate>
    </Suspense>
  );
}

// 확인하는 동안 보이는 모양. 냉장고 화면(page.tsx)이 처음 그리는 모양(제목 + 불러오는 중)과 같게 두어
// 확인이 끝나고 냉장고로 바뀔 때 화면이 덜컹이지 않게 한다
function FridgeShell() {
  return (
    <div className="flex flex-1 flex-col">
      <header className="flex h-14 items-center px-4">
        <h1 className="text-lg font-semibold">내 냉장고</h1>
      </header>
      <p className="px-4 text-muted-foreground">불러오는 중</p>
    </div>
  );
}

async function OnboardingGate({ children }: { children: ReactNode }) {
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
  // 확인에 실패하면 냉장고를 막지 않는다. 다음에 냉장고를 열 때 다시 확인한다.
  // 행이 없으면 온보딩 저장이 늘 실패하니 보내지 않는다 (콜백, 온보딩 화면과 같은 기준)
  if (error) {
    console.error("냉장고: 온보딩 여부 확인 실패", error);
    return children;
  }
  if (profile && profile.onboarded_at === null) {
    // 마치면 냉장고로 돌아온다 (next가 없으면 냉장고)
    redirect("/onboarding");
  }
  return children;
}
