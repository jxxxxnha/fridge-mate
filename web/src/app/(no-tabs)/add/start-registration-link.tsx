"use client";

import type { ComponentProps } from "react";
import Link from "next/link";
import type { RegistrationSource } from "@/lib/event-log";
import { startFlow } from "@/lib/registration-flow";
import { useOncePerVisit } from "@/lib/use-once-per-visit";

// 등록 방식을 고르는 링크. 누르면 등록을 시작한 기록을 남긴다 (LOG-3)
export function StartRegistrationLink({
  source,
  ...props
}: { source: RegistrationSource } & Omit<ComponentProps<typeof Link>, "onNavigate">) {
  const once = useOncePerVisit();
  return (
    <Link
      {...props}
      onNavigate={() => {
        if (once()) startFlow(source);
      }}
    />
  );
}
