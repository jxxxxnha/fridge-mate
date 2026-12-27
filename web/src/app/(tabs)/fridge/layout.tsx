import { Suspense } from "react";
import { OnboardingGate } from "@/components/onboarding-gate";
import { onboardingPath } from "@/lib/safe-next-path";
import { FridgeShell } from "./fridge-shell";

// 냉장고 탭의 틀 (AUTH-3). 온보딩을 마치지 않았으면 온보딩으로 보낸다 (onboarding-gate.tsx).
// 첫 화면은 홈이지만 등록을 마치면 냉장고로 오고 주소로 바로 열 수도 있어서, 홈과 같이 여기서도 확인한다.
// 마치면 냉장고로 돌아온다. 냉장고 안 장면(page.tsx), 실온 칸(room/page.tsx), 목록(list/page.tsx)이 이 틀을 같이 쓴다.
// page.tsx가 아니라 이 파일에 두는 것은 냉장고 목록 작업(FRIDGE)과 같은 파일을 고치지 않기 위해서다.
export default function FridgeLayout({ children }: LayoutProps<"/fridge">) {
  return (
    // 로그인 쿠키로 DB를 읽어서 Suspense로 감싼다 (Cache Components).
    // 확인하는 동안에는 지금 주소의 화면과 같은 모양을 보여 준다 (fridge-shell.tsx)
    <Suspense fallback={<FridgeShell />}>
      <OnboardingGate sendTo={onboardingPath("/fridge")}>{children}</OnboardingGate>
    </Suspense>
  );
}
