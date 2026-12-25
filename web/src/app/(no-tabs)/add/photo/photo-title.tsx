"use client";

import { useSearchParams } from "next/navigation";
import { isSourceType, SOURCE_TYPE_LABELS, UNKNOWN_SOURCE_LABEL } from "@/lib/source-type";

// 사진 화면 제목의 글자. 주소의 source_type에 따라 바뀐다.
// 브라우저에서 주소를 읽어서, 앱 안에서 넘어올 때 서버 응답을 기다리지 않고 바로 맞는 제목이 뜬다.
export function PhotoTitle() {
  const sourceType = useSearchParams().get("source_type");
  return isSourceType(sourceType) ? SOURCE_TYPE_LABELS[sourceType] : UNKNOWN_SOURCE_LABEL;
}
