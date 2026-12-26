"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { TOAST_ABOVE_SHAKE } from "@/components/undo-toast";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { APP_NAME } from "@/lib/app-info";
import { formatDaysLeft } from "@/lib/expiry";
import { getTurnOnNotice, onPushTurnedOn, rememberDeclined, turnOnPush } from "@/lib/push/browser";

const NOTICE_MS = 5000;

// 알림을 켤지 묻는 안내 (NOTI-3). 언제 뜨는지는 fridge-prompt.tsx가 정한다.
// 켜거나 받지 않기를 고를 때까지 앱을 열 때마다 한 번씩 다시 뜬다. 고르지 않고 닫으면 앱을 쓰는 동안은 또 뜨지 않는다.
// 휴대폰의 허용 창은 거절하면 다시 띄울 수 없어서, 어떤 알림이 오는지 먼저 보여 주고 [알림 켜기]를 눌렀을 때만 띄운다.
// 로그아웃하면 이 기기의 알림이 꺼지므로 다시 로그인한 뒤에도 뜬다. 이때는 이미 허용한 기기라 허용 창 없이 바로 켜진다.
// 뜨지 않는 기기는 shouldAskPush에 적었다.
export function PushPrompt({
  open,
  onClose,
  aboveShake,
}: {
  open: boolean;
  onClose: () => void;
  /** 냉장고 안이면 [냉장고 털기]를 가리지 않게 되돌리기 알림처럼 그 위에 띄운다 */
  aboveShake: boolean;
}) {
  const [pending, setPending] = useState(false);
  /** 켜지 못한 까닭. 보이는 동안에도 다시 누를 수 있다 */
  const [notice, setNotice] = useState<string | null>(null);
  /** 알림을 받지 않기로 했을 때 보여 주는, 다시 켤 수 있는 곳 */
  const [changeAt, setChangeAt] = useState<string | null>(null);

  useEffect(() => {
    if (!changeAt) return;
    const timer = setTimeout(() => setChangeAt(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [changeAt]);

  // 다른 화면으로 가도 Next.js가 이 화면을 숨겨 두고 상태를 남긴다 (Activity). 돌아왔을 때 떠 있지 않게 지운다
  useEffect(() => () => setChangeAt(null), []);

  // 실패로 알린 켜기가 뒤늦게 성공했거나 다른 탭에서 켰으면 물을 것이 없다
  useEffect(() => {
    if (!open) return;
    return onPushTurnedOn(() => {
      setNotice(null);
      onClose();
    });
  }, [open, onClose]);

  async function turnOn() {
    setPending(true);
    setNotice(null);
    const result = await turnOnPush();
    setPending(false);
    setNotice(getTurnOnNotice(result));
    if (result === "on" || result === "denied" || result === "stopped") onClose();
    // 허용 창에서 거절하면 앱에서는 다시 물을 수 없다
    if (result === "denied") setChangeAt("휴대폰 설정에서 변경");
  }

  // 휴대폰의 허용 창을 띄우지 않고 앱에서만 거절한다. 그래서 나중에 알림 설정(MY-2)에서 켤 수 있다
  function decline() {
    onClose();
    setChangeAt("마이페이지에서 변경");
    rememberDeclined(true);
  }

  return (
    <>
      <Drawer open={open} onOpenChange={(next) => !next && onClose()}>
        <DrawerContent className="mx-auto max-w-[480px] pb-[env(safe-area-inset-bottom)]">
          <div className="flex flex-col gap-5 p-4">
            <div className="flex flex-col gap-1">
              <DrawerTitle className="text-lg font-semibold">소비기한 알림</DrawerTitle>
              <DrawerDescription className="text-base">하루 한 번</DrawerDescription>
            </div>

            {/* 실제로 오는 알림과 같은 모양의 예시 */}
            <div className="flex items-center gap-3 rounded-lg bg-muted p-3">
              <Image src="/icons/icon-192.png" alt="" width={40} height={40} />
              <div className="flex min-w-0 flex-col">
                <p className="text-sm text-muted-foreground">{APP_NAME}</p>
                <p className="text-base">
                  우유 {formatDaysLeft(3)}, 두부 {formatDaysLeft(0)}
                </p>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              {notice && (
                <p role="alert" className="text-base break-keep text-destructive">
                  {notice}
                </p>
              )}
              <Button type="button" onClick={turnOn} disabled={pending} className="h-12 text-base">
                {pending ? "켜는 중" : "알림 켜기"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={decline}
                disabled={pending}
                className="h-12 text-base"
              >
                받지 않기
              </Button>
            </div>
          </div>
        </DrawerContent>
      </Drawer>

      {/* 자리와 모양은 되돌리기 알림(UndoToast)과 같다. 오른쪽 + 버튼을 가리지 않게 비운다 */}
      {changeAt && (
        <div
          className={cn(
            "pointer-events-none fixed inset-x-0 z-20 mx-auto w-full max-w-[480px]",
            aboveShake ? TOAST_ABOVE_SHAKE : "bottom-[calc(5rem+env(safe-area-inset-bottom))]",
          )}
        >
          <div
            role="status"
            className={cn(
              "flex h-14 flex-col justify-center rounded-lg bg-foreground px-4 text-background shadow-lg",
              aboveShake ? "mr-4 ml-5" : "mr-20 ml-4",
            )}
          >
            <p className="font-semibold">알림 꺼짐</p>
            <p className="text-sm">{changeAt}</p>
          </div>
        </div>
      )}
    </>
  );
}
