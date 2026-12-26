"use client";

import { CopyAddress, UseChromeNotice } from "@/components/install-guide";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { cancelInstallDialog, closeInstallGuide } from "@/lib/install-guide";
import { openInstallDialog } from "@/lib/install-prompt";

// 안드로이드에서 홈 화면에 추가할지 묻는 안내 (NOTI-6). 언제 뜨는지는 fridge-prompt.tsx가 정한다.
// 닫으면 이 브라우저에서는 다시 뜨지 않는다. 마이페이지의 [홈 화면 추가 방법]에서 다시 본다.
// [추가]를 누른 뒤 휴대폰의 설치 창에서 취소하면 다음에 앱을 열 때 한 번 더 묻는다.
// 삼성 인터넷에서는 [추가] 대신 Chrome으로 옮겨 추가하라고 안내한다. 삼성 인터넷으로 추가한 앱은 알림이 켜지지 않을 수 있다.
export function InstallPrompt({
  open,
  onClose,
  useChrome,
}: {
  open: boolean;
  onClose: () => void;
  /** 삼성 인터넷인지 */
  useChrome: boolean;
}) {
  // [닫기]뿐 아니라 바깥을 누르거나 아래로 밀어도 닫은 것으로 본다
  function close() {
    closeInstallGuide();
    onClose();
  }

  // 설치 창은 누름 처리 안에서 바로 띄워야 해서 안내를 닫기 전에 연다
  async function add() {
    const installing = openInstallDialog();
    onClose();
    if (await installing) closeInstallGuide();
    else cancelInstallDialog();
  }

  return (
    <Drawer open={open} onOpenChange={(next) => !next && close()}>
      <DrawerContent className="mx-auto max-w-[480px] pb-[env(safe-area-inset-bottom)]">
        <div className="flex flex-col gap-5 p-4">
          <div className="flex flex-col gap-1">
            <DrawerTitle className="text-lg font-semibold">홈 화면에 추가</DrawerTitle>
            {useChrome && (
              <DrawerDescription render={<div />}>
                <UseChromeNotice />
              </DrawerDescription>
            )}
          </div>
          <div className="flex flex-col gap-2">
            {useChrome ? (
              <CopyAddress />
            ) : (
              <Button type="button" onClick={add} className="h-12 text-base">
                추가
              </Button>
            )}
            <Button type="button" variant="ghost" onClick={close} className="h-12 text-base">
              닫기
            </Button>
          </div>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
