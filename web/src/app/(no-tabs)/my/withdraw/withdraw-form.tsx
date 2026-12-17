"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { canGoBackInApp } from "@/components/history-tracker";
import { Button } from "@/components/ui/button";
import { withdraw, type WithdrawResult } from "./actions";

// 탈퇴 화면 하단의 [탈퇴] [취소]. 되돌릴 수 없어서 [탈퇴]는 위험 색으로 둔다 (DESIGN.md 5장 8번)
export function WithdrawForm() {
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState<Extract<WithdrawResult, { status: "error" }> | null>(null);
  const router = useRouter();

  function cancel() {
    if (canGoBackInApp()) router.back();
    else router.replace("/my");
  }

  function submit() {
    if (pending) return;
    setFailed(null);
    startTransition(async () => {
      let result: WithdrawResult;
      try {
        result = await withdraw();
      } catch (error) {
        console.error("탈퇴: 요청 실패", error);
        result = { status: "error", message: "탈퇴 실패" };
      }
      if (result.status === "error") {
        setFailed(result);
        return;
      }
      await unsubscribePush();
      // 화면에 남은 데이터와 Router Cache를 모두 버리려고 새로 불러온다.
      // replace라서 뒤로 가기로 탈퇴 화면에는 돌아오지 않는다. 그 앞의 마이페이지 기록은 남지만, 들어가면 proxy가 로그인 화면으로 보낸다
      window.location.replace("/login");
    });
  }

  return (
    // 하단 고정. 홈 바에 가리지 않게 여백은 화면 틀(no-tabs layout)이 둔다
    <div className="sticky bottom-0 flex flex-col gap-2 border-t border-border bg-background px-4 py-3">
      {failed && (
        <div className="flex items-center justify-between gap-3">
          <p role="alert" className="text-destructive">
            {failed.message}
          </p>
          {failed.needsLogin && (
            <Link
              // 다시 로그인하면 이 화면으로 돌아온다
              href={`/login?${new URLSearchParams({ next: "/my/withdraw" })}`}
              className="flex h-11 shrink-0 items-center rounded-lg border border-border px-4 text-base active:bg-muted"
            >
              로그인
            </Link>
          )}
        </div>
      )}
      <Button type="button" variant="destructive" onClick={submit} disabled={pending} className="h-12 text-base">
        {pending ? "탈퇴 중" : "탈퇴"}
      </Button>
      <Button type="button" variant="ghost" onClick={cancel} disabled={pending} className="h-12 text-base">
        취소
      </Button>
    </div>
  );
}

// 이 브라우저의 알림 구독을 푼다. DB의 구독(push_subscriptions)은 계정과 함께 지워졌지만,
// 브라우저 쪽 구독은 남아 있어서, 같은 기기로 다시 가입하면 탈퇴한 계정의 구독이 그대로 쓰일 수 있다.
// NOTI-3(#192)은 로그아웃 때 브라우저 구독을 두고 다음 로그인 때 정리한다. 탈퇴는 계정이 사라지니 여기서 바로 푼다.
// NOTI-3이 합쳐지면 그쪽 브라우저 구독 함수(lib/push/browser.ts)로 바꾼다.
// 탈퇴가 성공한 뒤에만 푼다. 실패했는데 먼저 풀면 DB에 남은 구독으로 알림이 가지 않는다.
// 서비스 워커가 없거나 푸는 데 실패해도 탈퇴는 이미 끝났으니 넘어간다
async function unsubscribePush() {
  try {
    if (!("serviceWorker" in navigator)) return;
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(
      registrations.map(async (registration) => {
        const subscription = await registration.pushManager?.getSubscription();
        await subscription?.unsubscribe();
      }),
    );
  } catch (error) {
    console.error("탈퇴: 알림 구독 풀기 실패", error);
  }
}
