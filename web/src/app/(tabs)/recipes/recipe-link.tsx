"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import type { RecipeEntry } from "@/lib/event-log";
import { sendEvent } from "@/lib/send-event";
import { useOncePerVisit } from "@/lib/use-once-per-visit";

// 추천 카드의 링크. 누르면 레시피를 누른 기록과 들어온 목록을 남긴다 (LOG-3)
export function RecipeLink({
  recipeId,
  entry,
  className,
  children,
}: {
  recipeId: number;
  /** 알림으로 연 추천 목록이면 notification */
  entry: RecipeEntry;
  className: string;
  children: ReactNode;
}) {
  const once = useOncePerVisit();
  return (
    <Link
      href={`/recipes/${recipeId}`}
      onClick={() => {
        if (once()) void sendEvent({ event_name: "recipe_clicked", properties: { recipe_id: recipeId, entry } });
      }}
      className={className}
    >
      {children}
    </Link>
  );
}
