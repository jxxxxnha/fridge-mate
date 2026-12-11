"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

// 사전을 불러오지 못했을 때의 [다시 시도]. 이 화면의 서버 부분을 다시 그려서 사전을 다시 읽는다.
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
