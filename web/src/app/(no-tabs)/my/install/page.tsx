import { BackButton } from "@/components/back-button";
import { InstallGuideView } from "./install-guide-view";

// 홈 화면 추가 방법 (NOTI-6): /my/install. 마이페이지의 [홈 화면 추가 방법]과 알림 설정에서 온다.
export default function InstallPage() {
  return (
    <div className="flex flex-1 flex-col">
      <header className="flex h-14 items-center gap-1 px-2">
        <BackButton fallback="/my" />
        <h1 className="text-lg font-semibold">홈 화면 추가 방법</h1>
      </header>
      <InstallGuideView />
    </div>
  );
}
