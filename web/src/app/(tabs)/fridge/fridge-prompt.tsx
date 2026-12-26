"use client";

import { useEffect, useState } from "react";
import { isAndroid, isInstalledApp, isSamsungInternet } from "@/lib/device";
import { isInstallGuideClosed } from "@/lib/install-guide";
import { canInstall } from "@/lib/install-prompt";
import { InstallPrompt } from "./install-prompt";
import { shouldAskPush } from "@/lib/push/browser";
import { PushPrompt } from "./push-prompt";

/** 재료 목록이 보인 다음에 올라오게 기다리는 시간 */
const SHOW_DELAY_MS = 800;
/** 설치할 수 있다는 브라우저의 신호는 앱이 열리고 조금 뒤에 온다. 연 지 이만큼 지나도 안 오면 이번에는 없는 것으로 본다 */
const INSTALL_SIGNAL_MS = 3000;

// 앱을 연 뒤 이미 하나를 보여 줬는지. 새로고침하거나 앱을 다시 열면 처음으로 돌아간다
let shownSinceOpen = false;

// 냉장고에 들어오면 저절로 올라오는 안내 창. 창이 연달아 뜨지 않게 앱을 한 번 여는 동안 하나만 띄운다.
// 삼성 인터넷에는 설치 신호를 기다리지 않고 Chrome으로 옮기라는 안내를 띄운다.
// 둘 다 해당되면 홈 화면 추가(NOTI-6)가 먼저고, 알림(NOTI-3)은 다음에 앱을 열 때 묻는다.
// aboveShake: 냉장고 안에서 띄우면 안내가 [냉장고 털기]를 가리지 않게 그 위에 둔다 (목록에서는 false)
export function FridgePrompt({ hasItems, aboveShake = false }: { hasItems: boolean; aboveShake?: boolean }) {
  const [sheet, setSheet] = useState<"install" | "use-chrome" | "push" | null>(null);

  useEffect(() => {
    if (shownSinceOpen) return;
    const mayInstall = isAndroid() && !isInstalledApp() && !isInstallGuideClosed();
    const useChrome = mayInstall && isSamsungInternet();
    let left = false;
    const timer = setInterval(async () => {
      // 앱을 막 열어서 신호가 아직 안 왔을 수 있으면 다음 차례까지 기다린다. performance.now()는 앱을 연 뒤 지난 시간이다
      if (mayInstall && !useChrome && !canInstall() && performance.now() < INSTALL_SIGNAL_MS) return;
      clearInterval(timer);
      // 재료를 처음 저장하면 냉장고로 돌아오므로, 알림은 그 직후에 처음 묻는다
      const install = useChrome ? "use-chrome" : mayInstall && canInstall() ? "install" : null;
      const next = install ?? (hasItems && (await shouldAskPush()) ? "push" : null);
      // 알림을 켰는지 확인하는 동안 다른 화면으로 갔으면 띄우지 않는다
      if (!next || left) return;
      shownSinceOpen = true;
      setSheet(next);
    }, SHOW_DELAY_MS);
    return () => {
      left = true;
      clearInterval(timer);
    };
  }, [hasItems]);

  // 다른 화면으로 가도 Next.js가 이 화면을 숨겨 두고 상태를 남긴다 (Activity). 돌아왔을 때 떠 있지 않게 닫는다
  useEffect(() => () => setSheet(null), []);

  const close = () => setSheet(null);

  return (
    <>
      <InstallPrompt open={sheet === "install"} onClose={close} useChrome={false} />
      <InstallPrompt open={sheet === "use-chrome"} onClose={close} useChrome />
      <PushPrompt open={sheet === "push"} onClose={close} aboveShake={aboveShake} />
    </>
  );
}
