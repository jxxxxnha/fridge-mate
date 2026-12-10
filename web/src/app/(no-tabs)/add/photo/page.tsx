import { Suspense } from "react";
import { BackButton } from "@/components/back-button";
import { PhotoTitle } from "./photo-title";

// 사진 찍기와 올리기 화면. 내용은 ADD-3에서 채운다.
// 등록 방식 선택(/add)에서 source_type=receipt 또는 photo를 붙여서 온다.
export default function AddPhotoPage() {
  return (
    <div className="flex flex-col">
      <header className="flex h-14 items-center gap-1 px-2">
        <BackButton fallback="/add" />
        {/*
          주소로 바로 들어오면 source_type을 미리 알 수 없어서 Suspense로 감싼다.
          앱 안에서 넘어올 때는 주소를 이미 알고 있어 fallback 없이 바로 제목이 뜬다.
        */}
        <Suspense fallback={<h1 className="text-lg font-semibold">사진 등록</h1>}>
          <PhotoTitle />
        </Suspense>
      </header>
      <p className="p-6 text-center text-muted-foreground">준비 중이에요</p>
    </div>
  );
}
