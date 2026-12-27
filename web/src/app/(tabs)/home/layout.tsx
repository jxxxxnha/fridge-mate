import { Suspense } from "react";
import { OnboardingGate } from "@/components/onboarding-gate";
import { DISCOVER_PATH } from "@/lib/safe-next-path";
import { FridgeDoor } from "./fridge-door";

// 홈 탭의 틀 (HOME-1). 첫 화면이라 온보딩을 마치지 않았으면 여기서 레시피 넘겨 보기로 보낸다 (onboarding-gate.tsx).
// 온보딩은 로그인할 때 먼저 묻는다. 건너뛴 사람이 앱을 열 때마다 다시 묻지 않게 여기서는 온보딩으로 보내지 않는다.
// 확인이 끝난 뒤에 홈을 그려서, 넘어가기 전에 홈이 잠깐 보이지 않게 한다 (냉장고 layout과 같은 방식).
export default function HomeLayout({ children }: LayoutProps<"/home">) {
  return (
    // 로그인 쿠키로 DB를 읽어서 Suspense로 감싼다 (Cache Components).
    // 확인하는 동안은 홈(page.tsx)이 처음 그리는 모양(빈 문 + [냉장고 열기])과 같게 두어, 홈으로 바뀔 때 덜컹이지 않는다
    <Suspense fallback={<FridgeDoor />}>
      <OnboardingGate sendTo={DISCOVER_PATH}>{children}</OnboardingGate>
    </Suspense>
  );
}
