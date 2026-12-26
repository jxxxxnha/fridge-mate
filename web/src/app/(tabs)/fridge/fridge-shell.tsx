"use client";

import { usePathname } from "next/navigation";
import { FridgeScene, SceneLoading } from "./fridge-scene";
import { FridgeScreen } from "./fridge-screen";

// 온보딩을 확인하는 동안(layout.tsx) 보이는 모양. 지금 주소의 화면이 처음 그리는 모양과 같게 두어
// 확인이 끝나고 화면이 바뀔 때 덜컹이지 않게 한다: 냉장고 안(/fridge)과 실온 칸(/fridge/room)은 그림만, 목록(/fridge/list)은 제목 + 불러오는 중
export function FridgeShell() {
  const pathname = usePathname();
  if (pathname === "/fridge/list") {
    return (
      <FridgeScreen>
        <p className="px-5 text-ink-sub">불러오는 중</p>
      </FridgeScreen>
    );
  }
  return (
    <FridgeScene place={pathname === "/fridge/room" ? "room" : "fridge"}>
      <SceneLoading />
    </FridgeScene>
  );
}
