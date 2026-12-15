"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { Button } from "@/components/ui/button";
import { consentPath } from "@/lib/image-consent";
import { giveImageConsent, type ConsentResult } from "./actions";

// 동의 화면 하단의 [동의] [나중에]. 주 버튼은 [동의] 하나다 (DESIGN.md 5장)
export function ConsentForm({ next, laterHref }: { next: string; laterHref: string }) {
  const [saving, startSaving] = useTransition();
  const [saveError, setSaveError] = useState<ConsentResult | null>(null);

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
    // 하단 고정. 홈 바에 가리지 않게 여백은 화면 틀(no-tabs layout)이 둔다
    <div className="sticky bottom-0 flex flex-col gap-2 border-t border-border bg-background px-4 py-3">
      {saveError && (
        <div className="flex items-center justify-between gap-3">
          <p role="alert" className="text-destructive">
            {saveError.message}
          </p>
          {saveError.needsLogin && (
            <Link
              // 다시 로그인하면 이 동의 화면으로 돌아온다
              href={`/login?${new URLSearchParams({ next: consentPath(next) })}`}
              className="flex h-11 shrink-0 items-center rounded-lg border border-border px-4 text-base active:bg-muted"
            >
              로그인
            </Link>
          )}
        </div>
      )}
      <Button type="button" onClick={consent} disabled={saving} className="h-12 text-base">
        {saving ? "저장 중" : "동의"}
      </Button>
      <Link
        href={laterHref}
        replace
        aria-disabled={saving}
        className="flex h-12 items-center justify-center rounded-lg text-base active:bg-muted aria-disabled:pointer-events-none aria-disabled:opacity-50"
      >
        나중에
      </Link>
    </div>
  );
}
