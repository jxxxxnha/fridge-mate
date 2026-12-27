"use client";

import { useState } from "react";
import Image from "next/image";
import { Image as ImageIcon } from "lucide-react";
import { cn } from "@/lib/utils";

// 레시피 카드 위쪽의 사진 칸 (시안 03). 높이 112px에 맞춰 사진 가운데를 잘라 보여 준다.
// 레시피 상세(시안 09) 맨 위의 사진도 이것을 쓴다. 높이만 className으로 바꾼다.
// 사진이 없거나 못 불러오면 같은 크기의 옅은 초록 칸에 그림 아이콘을 둔다.
// 못 불러온 것을 알려면 onError를 받아야 해서 브라우저에서 도는 컴포넌트로 뺐다.
// 사진은 식약처 서버 주소라 최적화 없이(unoptimized) 그대로 띄운다.
export function RecipeThumbnail({
  src,
  loading,
  className,
}: {
  src: string | null;
  /** eager면 화면에 들어오기 전에 받아 둔다 (레시피 넘겨 보기의 다음 카드) */
  loading?: "eager" | "lazy";
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={cn(
          "flex h-28 items-center justify-center border-b-[1.5px] border-dashed border-main/30 bg-main-tint",
          className,
        )}
      >
        <ImageIcon aria-hidden className="size-6.5 text-main/50" strokeWidth={1.8} />
      </div>
    );
  }

  return (
    <div className={cn("relative h-28 bg-main-tint", className)}>
      <Image
        src={src}
        alt=""
        fill
        unoptimized
        loading={loading}
        className="object-cover"
        onError={() => setFailed(true)}
      />
    </div>
  );
}
