"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

// 서버에서 읽기에 실패했을 때의 [다시 시도]. 지금 화면의 서버 부분을 다시 그려서 다시 읽는다.
// 직접 입력(사전 읽기), 인식 결과 확인(인식 기록 읽기)에서 쓴다.
export function RetryButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <Button
      type="button"
      variant="outline"
      disabled={pending}
      onClick={() => startTransition(() => router.refresh())}
      className="h-11 shrink-0 px-4 text-base"
    >
      다시 시도
    </Button>
  );
}
