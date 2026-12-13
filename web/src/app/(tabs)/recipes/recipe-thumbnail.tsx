"use client";

import { useState } from "react";
import Image from "next/image";
import { CookingPot } from "lucide-react";

// 레시피 카드의 사진 칸. 사진이 없거나 못 불러오면 같은 크기 칸에 냄비 아이콘을 둔다.
// 못 불러온 것을 알려면 onError를 받아야 해서 브라우저에서 도는 컴포넌트로 뺐다.
// 사진은 식약처 서버 주소라 상세 화면과 같이 최적화 없이(unoptimized) 그대로 띄운다.
export function RecipeThumbnail({ src }: { src: string | null }) {
  const [failed, setFailed] = useState(false);

  return (
    <div className="relative flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
      {src && !failed ? (
        <Image
          src={src}
          alt=""
          fill
          unoptimized
          sizes="80px"
          className="object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <CookingPot aria-hidden className="size-6 text-muted-foreground" />
      )}
    </div>
  );
}
