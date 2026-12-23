"use client";

import { useState } from "react";
import Image from "next/image";
import { CookingPot } from "lucide-react";

// 폴라로이드의 레시피 사진. 못 불러오면 같은 자리에 냄비 아이콘을 둔다 (레시피 카드의 사진 칸과 같다).
// 못 불러온 것을 알려면 onError를 받아야 해서 브라우저에서 도는 컴포넌트로 뺐다.
// 사진은 식약처 서버 주소라 레시피 카드와 같이 최적화 없이(unoptimized) 그대로 띄운다.
// 레시피 이름이 사진 아래에 손글씨로 있어서 사진에는 따로 이름을 달지 않는다
export function PolaroidPhoto({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return <CookingPot aria-hidden className="absolute inset-0 m-auto size-6 text-door-ink-sub" />;
  }
  return (
    <Image src={src} alt="" fill unoptimized sizes="170px" className="object-cover" onError={() => setFailed(true)} />
  );
}
