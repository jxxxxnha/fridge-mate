import { Suspense } from "react";
import { UndoToast } from "@/components/undo-toast";
import { FridgeScene, SceneLoading } from "../fridge-scene";
import { SceneItems, type SceneSearchParams } from "../scene-items";

// 내 냉장고 · 실온 칸 (시안 02-4). 실온 재료를 철제 선반 4개에 놓는다 (fridge-layout.ts의 layoutRoom).
// 냉장고 안의 [실온]과 "실온 N", 빈 냉장고의 [실온 재료 보기]에서 오고, 실온 재료를 등록하면 등록을 마친 뒤 여기로 온다 (after-register.ts).
// 배경과 재료 자리 말고는 냉장고 안(../page.tsx)과 같다: 꼬리표, 옆으로 넘기기, 개수 줄, [냉장고 털기]
export default function RoomPage({ searchParams }: { searchParams: SceneSearchParams }) {
  return (
    <>
      <FridgeScene place="room">
        <Suspense fallback={<SceneLoading />}>
          <SceneItems place="room" searchParams={searchParams} />
        </Suspense>
      </FridgeScene>
      <UndoToast aboveShake />
    </>
  );
}
