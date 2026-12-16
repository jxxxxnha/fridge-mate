"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { APP_NAME } from "@/lib/app-info";
import { formatDaysLeft } from "@/lib/expiry";
import { isPushSupported, turnOnPush } from "@/lib/push/browser";

// 이 기기에서 [받지 않기]를 골랐는지 적어 두는 이름
const DECLINED_KEY = "fridgeMatePushDeclined";
const NOTICE_MS = 5000;

// 앱을 연 뒤 이미 한 번 보여 줬는지. 새로고침하거나 앱을 다시 열면 처음으로 돌아간다
let shownSinceOpen = false;

function hasDeclined(): boolean {
  try {
    return localStorage.getItem(DECLINED_KEY) !== null;
  } catch {
    // 저장소가 막힌 브라우저에서는 고른 것을 적어 둘 수 없다. 열 때마다 묻지 않게 이미 고른 것으로 친다
    return true;
  }
}

// 알림을 켤지 묻는 안내 (NOTI-3). 냉장고에 재료가 있으면 뜬다. 재료를 처음 저장하면 냉장고로 돌아오므로 그 직후에 처음 뜬다.
// 켜거나 받지 않기를 고를 때까지 앱을 열 때마다 한 번씩 다시 뜬다. 고르지 않고 닫으면 앱을 쓰는 동안은 또 뜨지 않는다.
// 휴대폰의 허용 창은 거절하면 다시 띄울 수 없어서, 어떤 알림이 오는지 먼저 보여 주고 [알림 켜기]를 눌렀을 때만 띄운다.
// 알림을 쓸 수 없는 브라우저(홈 화면에 추가하지 않은 아이폰 등)와 허용 창에서 이미 고른 기기에는 뜨지 않는다.
export function PushPrompt() {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  /** 알림을 받지 않기로 했을 때 보여 주는, 다시 켤 수 있는 곳 */
  const [changeAt, setChangeAt] = useState<string | null>(null);

  useEffect(() => {
    if (shownSinceOpen || !isPushSupported() || Notification.permission !== "default" || hasDeclined()) return;
    // 저장한 재료가 목록에 보인 다음에 올라오게 잠깐 기다린다
    const timer = setTimeout(() => {
      shownSinceOpen = true;
      setOpen(true);
    }, 800);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!changeAt) return;
    const timer = setTimeout(() => setChangeAt(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [changeAt]);

  // 다른 화면으로 가도 Next.js가 이 화면을 숨겨 두고 상태를 남긴다 (Activity). 돌아왔을 때 떠 있지 않게 닫는다
  useEffect(
    () => () => {
      setOpen(false);
      setChangeAt(null);
    },
    [],
  );

  async function turnOn() {
    setPending(true);
    setFailed(false);
    const result = await turnOnPush();
    setPending(false);
    if (result === "failed") setFailed(true);
    // 고르지 않고 허용 창만 닫았으면(dismissed) 다시 누를 수 있게 둔다
    else if (result !== "dismissed") setOpen(false);
    // 허용 창에서 거절하면 앱에서는 다시 물을 수 없다
    if (result === "denied") setChangeAt("휴대폰 설정에서 변경");
  }

  // 휴대폰의 허용 창을 띄우지 않고 앱에서만 거절한다. 그래서 나중에 알림 설정(MY-2)에서 켤 수 있다
  function decline() {
    setOpen(false);
    setChangeAt("마이페이지에서 변경");
    localStorage.setItem(DECLINED_KEY, "1");
  }

  return (
    <>
      <Drawer open={open} onOpenChange={setOpen}>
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
              {failed && (
                <p role="alert" className="text-base text-destructive">
                  알림 켜기 실패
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
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-20 mx-auto w-full max-w-[480px]">
          <div
            role="status"
            className="mr-20 ml-4 flex h-14 flex-col justify-center rounded-lg bg-foreground px-4 text-background shadow-lg"
          >
            <p className="font-semibold">알림 꺼짐</p>
            <p className="text-sm">{changeAt}</p>
          </div>
        </div>
      )}
    </>
  );
}
