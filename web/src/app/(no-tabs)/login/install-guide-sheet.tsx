"use client";

import { useEffect, useState } from "react";
import { cn } from "cn";
import { InstallSteps, OpenInBrowser } from "@/components/install-guide";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { isInstalledApp, isIos } from "@/lib/device";
import {
  closeInstallGuide,
  getInAppNotice,
  getInstallGuide,
  getIosReason,
  isInstallGuideClosed,
  type InstallGuide,
} from "@/lib/install-guide";

const SHOW_DELAY_MS = 800;

// 처음 들어왔을 때 로그인 화면에서 올라오는 홈 화면 추가 안내 (NOTI-6).
// 아이폰은 홈 화면에 추가한 앱에서 다시 로그인해야 할 수 있어서, 로그인하기 전에 보여 준다.
// 안드로이드는 로그인한 뒤 냉장고에서 설치 버튼으로 안내한다 (install-prompt.tsx). 카카오톡 같은 앱 안에서 열었을 때만 여기서 알린다.
// 닫으면 이 브라우저에서는 다시 뜨지 않는다. 마이페이지의 [홈 화면 추가 방법]에서 다시 본다.
// 접시 장면(login-stage.tsx)은 이 창이 볼일을 마친 뒤에 시작한다. 띄우지 않기로 했거나 창이 다 닫혔으면 onDoneChange(true)를 부른다.
export function InstallGuideSheet({ onDoneChange }: { onDoneChange: (done: boolean) => void }) {
  const [open, setOpen] = useState(false);
  /** 닫히는 동안에도 내용이 남아 있게 open과 따로 둔다 */
  const [guide, setGuide] = useState<InstallGuide | null>(null);

  useEffect(() => {
    const found = isInstalledApp() || isInstallGuideClosed() ? null : getInstallGuide();
    if (!found || (found.kind !== "in-app" && !isIos())) {
      onDoneChange(true);
      return;
    }
    const timer = setTimeout(() => {
      setGuide(found);
      setOpen(true);
      onDoneChange(false);
    }, SHOW_DELAY_MS);
    return () => {
      clearTimeout(timer);
      // 다른 화면으로 가도 Next.js가 이 화면을 숨겨 두고 상태를 남긴다 (Activity). 돌아왔을 때 떠 있지 않게 닫는다
      setOpen(false);
    };
  }, [onDoneChange]);

  // [닫기]뿐 아니라 바깥을 누르거나 아래로 밀어도 닫은 것으로 본다
  function close() {
    closeInstallGuide();
    setOpen(false);
  }

  return (
    <Drawer
      open={open}
      onOpenChange={(next) => !next && close()}
      onOpenChangeComplete={(next) => !next && onDoneChange(true)}
    >
      <DrawerContent className="mx-auto max-w-[480px] pb-[env(safe-area-inset-bottom)]">
        {guide && (
          <div className="flex flex-col gap-5 overflow-y-auto p-4">
            <div className="flex flex-col gap-1">
              <DrawerTitle className="text-lg font-semibold">홈 화면에 추가</DrawerTitle>
              <DrawerDescription className="text-base">
                {guide.kind === "in-app" ? getInAppNotice(guide.appName) : getIosReason()}
              </DrawerDescription>
            </div>
            {guide.kind === "steps" && <InstallSteps steps={guide.steps} />}
            {/* 순서는 길어서 작은 화면에서 밀어 봐야 한다. [닫기]는 늘 보이게 아래에 붙여 둔다 */}
            <div
              className={cn("flex flex-col gap-2", guide.kind === "steps" && "sticky bottom-0 -mx-4 -mb-4 bg-popover p-4 pt-0")}
            >
              {guide.kind === "in-app" && <OpenInBrowser />}
              <Button
                type="button"
                variant={guide.kind === "in-app" ? "ghost" : "outline"}
                onClick={close}
                className="h-12 text-base"
              >
                닫기
              </Button>
            </div>
          </div>
        )}
      </DrawerContent>
    </Drawer>
  );
}
