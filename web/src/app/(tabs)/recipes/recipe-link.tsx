"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { sendEvent } from "@/lib/send-event";
import { useOncePerVisit } from "@/lib/use-once-per-visit";

// 추천 카드의 링크. 누르면 레시피를 누른 기록을 남긴다 (LOG-3)
export function RecipeLink({
  recipeId,
  className,
  children,
}: {
  recipeId: number;
  className: string;
  children: ReactNode;
}) {
  const once = useOncePerVisit();
  return (
    <Link
      href={`/recipes/${recipeId}`}
      onClick={() => {
        if (once()) void sendEvent({ event_name: "recipe_clicked", properties: { recipe_id: recipeId } });
      }}
      className={className}
    >
      {children}
    </Link>
  );
}
