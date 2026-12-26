/**
 * 재료 등록을 마친 뒤 갈 주소 (직접 입력, 사진·영수증 확인). 방금 넣은 재료가 보이는 장면으로 간다.
 * 받은 재료가 모두 실온이면 실온 칸, 냉장·냉동이 하나라도 있으면 냉장고 안이다.
 * 사진·영수증 확인은 한 번에 저장한 재료를 모두, 직접 입력은 마지막에 저장한 재료 하나만 넘긴다.
 * ?added=1: 장면이 방금 넣은 재료가 있는 장을 펴서 튀어나오게 한다 (scene-items.tsx)
 */
export function afterRegisterPath(storageTypes: readonly (string | null)[]): string {
  const onlyRoom = storageTypes.length > 0 && storageTypes.every((type) => type === "room");
  return onlyRoom ? "/fridge/room?added=1" : "/fridge?added=1";
}
