"use client";

import { useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";

// 뒤로 가기: 왔던 화면으로 돌아간다.
// 주소를 직접 쳐서 들어와 돌아갈 기록이 없으면 fallback(기본 /)으로 보낸다.
// /는 첫 화면으로 보내므로, 첫 화면이 바뀌어도 여기는 고치지 않아도 된다.
export function BackButton({ fallback = "/" }: { fallback?: string }) {
  const router = useRouter();

  return (
    <button
      type="button"
      aria-label="뒤로 가기"
      onClick={() => {
        if (window.history.length > 1) router.back();
        else router.push(fallback);
      }}
      className="flex size-10 items-center justify-center"
    >
      <ChevronLeft className="size-6" />
    </button>
  );
}
