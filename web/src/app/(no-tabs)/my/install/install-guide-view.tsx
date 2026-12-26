"use client";

import { useState, useSyncExternalStore } from "react";
import { CopyAddress, InstallSteps, OpenInBrowser, UseChromeNotice } from "@/components/install-guide";
import { Button } from "@/components/ui/button";
import { isInstalledApp, isIos } from "@/lib/device";
import { getInAppNotice, getInstallGuide, getIosReason } from "@/lib/install-guide";
import { canInstall, openInstallDialog, subscribeCanInstall } from "@/lib/install-prompt";

const noSubscribe = () => () => {};

// 로그인 화면과 냉장고에서 뜨는 안내와 같은 내용을 한 화면으로 보여 준다.
export function InstallGuideView() {
  // 어떤 기기인지는 브라우저만 안다. 서버에서 그릴 때는 비워 둔다
  const isBrowser = useSyncExternalStore(noSubscribe, () => true, () => false);
  const installable = useSyncExternalStore(subscribeCanInstall, canInstall, () => false);
  const [pending, setPending] = useState(false);
  const [added, setAdded] = useState(false);

  if (!isBrowser) return null;

  async function add() {
    setPending(true);
    setAdded(await openInstallDialog());
    setPending(false);
  }

  const guide = getInstallGuide();

  if (added || isInstalledApp()) return <p className="px-4 pt-2">홈 화면에 추가됨</p>;
  if (!guide) return <p className="px-4 pt-2">휴대폰 브라우저에서 가능</p>;

  return (
    <div className="flex flex-col gap-6 px-4 pt-2">
      {guide.kind === "in-app" ? (
        <>
          <p>{getInAppNotice(guide.appName)}</p>
          <OpenInBrowser />
        </>
      ) : guide.kind === "use-chrome" ? (
        <>
          <UseChromeNotice />
          <div className="flex flex-col gap-2">
            <CopyAddress />
          </div>
        </>
      ) : installable ? (
        <Button type="button" onClick={add} disabled={pending} className="h-12 text-base">
          홈 화면에 추가
        </Button>
      ) : (
        <>
          {isIos() && <p className="text-muted-foreground">{getIosReason()}</p>}
          <InstallSteps steps={guide.steps} />
        </>
      )}
    </div>
  );
}
