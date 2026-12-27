import { Suspense } from "react";
import { UndoToast } from "@/components/undo-toast";
import { FridgeScene, SceneLoading } from "./fridge-scene";
import { SceneItems, type SceneSearchParams } from "./scene-items";

// 내 냉장고 · 냉장고 안 (DESIGN-4 시안 02). 냉장고 탭의 첫 화면이다. 홈의 [냉장고 열기]와 재료 등록을 마친 뒤 여기로 온다.
// 냉장·냉동 재료를 선반에 놓고(fridge-layout.ts) 임박 재료에 남은 날 꼬리표를 단다. 재료를 누르면 재료 상세로 간다.
// 한 장보다 많으면 옆으로 넘겨 본다 (scene-pager.tsx). 실온 재료는 실온 칸(room/page.tsx)에 있다.
// 위: [냉장고 | 실온 | 목록](fridge-scene.tsx가 그린다). 아래: 개수 줄, [냉장고 털기](→ 완료 창, shake-button.tsx).
// 움직임 (DESIGN-5, globals.css의 fm-*): 임박 재료 흔들림, 방금 등록한 재료 튀어나옴, 털기와 닫기. 홈에서 문이 열리는 것은 lib/door-opening.ts.
// 등록·수정·다 먹음 뒤 바로 반영되도록 캐시하지 않고 요청마다 읽는다.
// 바꾸는 쪽이 revalidatePath("/fridge", "layout")를 불러 두 장면과 목록을 같이 새로 그린다
// ?added=1: 등록 화면이 저장을 마치고 보낸 것. 방금 넣은 재료가 튀어나온다 (fridge-layout.ts의 recentItemIds)
export default function FridgePage({ searchParams }: { searchParams: SceneSearchParams }) {
  return (
    <>
      <FridgeScene place="fridge">
        {/* 로그인 쿠키로 DB를 읽어서 Suspense로 감싼다 (Cache Components). 냉장고 안 그림은 먼저 뜬다 */}
        <Suspense fallback={<SceneLoading />}>
          <SceneItems place="fridge" searchParams={searchParams} />
        </Suspense>
      </FridgeScene>
      {/* 상세에서 다 먹음·버림을 누르고 돌아오면 5초 동안 되돌리기를 보여 준다 (FRIDGE-3). [냉장고 털기]를 가리지 않게 그 위에 띄운다 */}
      <UndoToast aboveShake />
    </>
  );
}
