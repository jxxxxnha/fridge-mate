"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { unstable_rethrow, useRouter } from "next/navigation";
import { cn } from "cn";
import { canGoBackInApp } from "@/components/history-tracker";
import { Button, buttonVariants } from "@/components/ui/button";
import { consentPath } from "@/lib/image-consent";
import { giveImageConsent, type ConsentResult } from "./actions";

// 동의 화면 하단의 [동의] [나중에]. 주 버튼은 [동의] 하나다 (DESIGN.md 5장). 모양은 온보딩 첫 단계와 같다 (시안 12)
export function ConsentForm({ next, laterHref }: { next: string; laterHref: string }) {
  const [saving, startSaving] = useTransition();
  const [saveError, setSaveError] = useState<ConsentResult | null>(null);
  const router = useRouter();

  // [나중에]는 왔던 화면(등록 방식)으로 돌아간다. 사진 화면 기록은 동의 화면으로 바뀌어 있어서,
  // 뒤로 가면 등록 방식 화면이 나온다. 새 기록을 쌓으면 [닫기]를 눌러도 같은 화면이 한 번 더 나온다.
  // 돌아갈 기록이 없으면(주소를 직접 침) 등록 방식 화면으로 바꾼다 (BackButton과 같은 방식)
  function later() {
    if (canGoBackInApp()) router.back();
    else router.replace(laterHref);
  }

  function consent() {
    if (saving) return;
    setSaveError(null);
    startSaving(async () => {
      try {
        // 성공하면 서버가 next 주소로 보내므로 돌아오는 값이 없다. 실패했을 때만 이유가 온다
        const result = await giveImageConsent(next);
        if (result?.status === "error") setSaveError(result);
      } catch (error) {
        // 성공하면 서버의 redirect가 Next.js 내부 신호(NEXT_REDIRECT)를 던진다. 실패가 아니니 돌려준다
        unstable_rethrow(error);
        console.error("사진 보관 동의: 저장 요청 실패", error);
        setSaveError({ status: "error", message: "저장 실패" });
      }
    });
  }

  return (
    // 하단 고정. 홈 바에 가리지 않게 그 높이만큼 아래를 비운다
    <div className="sticky bottom-0 flex flex-col gap-2 border-t border-line-strong bg-background px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)]">
      {saveError && (
        <div className="flex items-center justify-between gap-3">
          <p role="alert" className="text-warn">
            {saveError.message}
          </p>
          {saveError.needsLogin && (
            <Link
              // 다시 로그인하면 이 동의 화면으로 돌아온다
              href={`/login?${new URLSearchParams({ next: consentPath(next) })}`}
              className={cn(buttonVariants({ variant: "sub", size: "cta" }), "h-11 shrink-0")}
            >
              로그인
            </Link>
          )}
        </div>
      )}
      <Button type="button" variant="main" size="cta" onClick={consent} disabled={saving}>
        {saving ? "저장 중" : "동의"}
      </Button>
      <Button
        type="button"
        variant="ghost"
        onClick={later}
        disabled={saving}
        className="h-11 rounded-sm text-[15px] font-semibold text-ink-sub"
      >
        나중에
      </Button>
    </div>
  );
}
