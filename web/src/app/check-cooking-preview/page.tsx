"use client";

import { useEffect } from "react";
import { CookingConfirmation } from "@/app/(no-tabs)/recipes/[id]/cooking-confirmation";

// 미리보기 375px 확인 전용. 검사 후 이 파일을 제거한다.
export default function CheckCookingPreview() {
  useEffect(() => {
    const timer = setTimeout(() => document.querySelector<HTMLButtonElement>("[data-check-cooking] button")?.click(), 300);
    return () => clearTimeout(timer);
  }, []);
  return <div data-check-cooking className="min-h-dvh p-5">
    <h1 className="text-2xl font-bold">화면 검사</h1>
    <div className="fixed inset-x-0 bottom-0 border-t border-border bg-background px-5 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-4">
      <CookingConfirmation recipeId={8} ingredients={[
        { ingredientId: 28, name: "달걀", mode: "quantity", quantity: 150, unit: "g" },
        { ingredientId: 2, name: "가다랑어포", mode: "all", quantity: null, unit: null },
      ]} />
    </div>
  </div>;
}
