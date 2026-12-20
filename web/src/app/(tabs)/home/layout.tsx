import { Suspense } from "react";
import { OnboardingGate } from "@/components/onboarding-gate";

// 홈 탭의 틀 (HOME-1). 첫 화면이라 온보딩을 마치지 않았으면 여기서 온보딩으로 보낸다 (onboarding-gate.tsx).
// 확인이 끝난 뒤에 홈을 그려서, 온보딩으로 넘어가기 전에 홈이 잠깐 보이지 않게 한다 (냉장고 layout과 같은 방식).
export default function HomeLayout({ children }: LayoutProps<"/home">) {
  return (
    // 로그인 쿠키로 DB를 읽어서 Suspense로 감싼다 (Cache Components)
    <Suspense fallback={<HomeShell />}>
      <OnboardingGate next="/home">{children}</OnboardingGate>
    </Suspense>
  );
}

// 확인하는 동안 보이는 모양. 홈 화면(page.tsx)이 처음 그리는 모양(제목 + 불러오는 중)과 같게 두어
// 확인이 끝나고 홈으로 바뀔 때 화면이 덜컹이지 않게 한다
function HomeShell() {
  return (
    <div className="flex flex-1 flex-col">
      <header className="flex h-14 items-center px-4">
        <h1 className="text-lg font-semibold">홈</h1>
      </header>
      <p className="px-4 text-muted-foreground">불러오는 중</p>
    </div>
  );
}
