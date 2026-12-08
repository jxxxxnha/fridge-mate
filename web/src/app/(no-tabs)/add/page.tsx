import Link from "next/link";
import { ChevronLeft } from "lucide-react";

// 등록 방식 선택 화면. 내용은 ADD-1에서 채운다.
// 탭 바가 없으니 돌아갈 길로 뒤로 가기만 둔다.
export default function AddPage() {
  return (
    <div className="flex flex-col">
      <header className="flex h-14 items-center gap-1 px-2">
        <Link
          href="/fridge"
          aria-label="뒤로 가기"
          className="flex size-10 items-center justify-center"
        >
          <ChevronLeft className="size-6" />
        </Link>
        <h1 className="text-lg font-semibold">식재료 등록</h1>
      </header>
    </div>
  );
}
