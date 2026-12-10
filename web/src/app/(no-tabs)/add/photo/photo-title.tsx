"use client";

import { useSearchParams } from "next/navigation";
import { isSourceType, SOURCE_TYPE_LABELS } from "@/lib/source-type";

// 사진 화면 제목. 주소의 source_type에 따라 바뀐다.
// 브라우저에서 주소를 읽어서, 앱 안에서 넘어올 때 서버 응답을 기다리지 않고 바로 맞는 제목이 뜬다.
// 모르는 값이면 공통 제목을 보여 준다.
export function PhotoTitle() {
  const sourceType = useSearchParams().get("source_type");

  return (
    <h1 className="text-lg font-semibold">
      {isSourceType(sourceType) ? SOURCE_TYPE_LABELS[sourceType] : "사진 등록"}
    </h1>
  );
}
