import type { ReactNode } from "react";
import Image from "next/image";
import { FlowScreen } from "@/components/flow-screen";
import { getIngredientPhoto } from "@/components/ingredient/ingredient-photos";
import { cn } from "@/lib/utils";

/** 장보기 화면(02-5, 02-6)의 틀. 탭 바가 비워 두는 아래 공간(tab-bar.tsx의 4rem)까지 배경이 이어진다 */
export function ShoppingScreen({ children }: { children: ReactNode }) {
  return (
    <FlowScreen
      title="장보기"
      fallback="/fridge"
      className="-mb-[calc(4rem+env(safe-area-inset-bottom))] pb-[calc(4rem+env(safe-area-inset-bottom))]"
    >
      {children}
    </FlowScreen>
  );
}

/** 원인 한 줄과 다음 행동 (DESIGN.md 2장) */
export function Notice({ message, action, className }: { message: string; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-h-11 items-center justify-between gap-3", className)}>
      <p role="status" className="text-ink-sub">
        {message}
      </p>
      {action}
    </div>
  );
}

/** 재료 사진. 사진이 없는 재료는 자리만 비운다. 이름이 옆에 있어서 화면 읽기 프로그램에는 알리지 않는다 */
export function Photo({ name, size }: { name: string; size: number }) {
  const photo = getIngredientPhoto(name);
  return (
    <span className="shrink-0" style={{ width: size, height: size }}>
      {photo && (
        <Image src={photo} alt="" width={size} height={size} unoptimized className="size-full object-contain drop-shadow-photo" />
      )}
    </span>
  );
}
