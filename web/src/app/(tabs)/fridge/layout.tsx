import { Suspense } from "react";
import { OnboardingGate } from "@/components/onboarding-gate";

// 냉장고 탭의 틀 (AUTH-3). 온보딩을 마치지 않았으면 온보딩으로 보낸다 (onboarding-gate.tsx).
// 첫 화면은 홈이지만 등록을 마치면 냉장고로 오고 주소로 바로 열 수도 있어서, 홈과 같이 여기서도 확인한다.
// 마치면 냉장고로 돌아온다.
// page.tsx가 아니라 이 파일에 두는 것은 냉장고 목록 작업(FRIDGE)과 같은 파일을 고치지 않기 위해서다.
export default function FridgeLayout({ children }: LayoutProps<"/fridge">) {
  return (
    // 로그인 쿠키로 DB를 읽어서 Suspense로 감싼다 (Cache Components)
    <Suspense fallback={<FridgeShell />}>
      <OnboardingGate next="/fridge">{children}</OnboardingGate>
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
