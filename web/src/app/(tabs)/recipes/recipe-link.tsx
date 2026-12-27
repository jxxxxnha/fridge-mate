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
  onNavigate,
  className,
  children,
}: {
  recipeId: number;
  /** 누른 목록을 연 곳 */
  entry: RecipeEntry;
  /** 이 화면을 떠나 상세로 갈 때 부른다. 새 탭으로 열 때는 부르지 않는다 */
  onNavigate?: () => void;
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
      onNavigate={onNavigate}
      className={className}
    >
      {children}
    </Link>
  );
}
