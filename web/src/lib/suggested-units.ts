// 재료마다 먼저 보여 줄 흔한 단위. DB를 부르지 않는 순수 함수다.
// 고르기 쉽게 하려는 것이지 막으려는 것이 아니다. 마트에서 바나나를 kg으로, 배를 봉으로 팔기도 하니
// 화면은 이 단위를 먼저 보여 주고 [기타]로 단위 목록(UNITS) 전체를 열어 준다. 저장 서버는 단위 목록 안이면 받는다.
//
// 흔한 단위:
// - 사전 기본 단위와 그 묶음: g이면 g·kg, ml이면 ml·L, 개면 개
// - 환산표(ingredient_unit_conversions)에 있는 그 재료의 단위: 대파 대, 마늘 쪽, 두부 모
// - 지금 저장된 단위와 그 묶음: 영수증에서 팩·봉으로 들어온 재료도 지금 값이 먼저 보이게 한다

import { UNITS, type Unit } from "@/lib/units"

const UNIT_GROUPS: Partial<Record<string, readonly Unit[]>> = {
  g: ["g", "kg"],
  kg: ["g", "kg"],
  ml: ["ml", "L"],
  L: ["ml", "L"],
}

function withGroup(unit: string): string[] {
  return [...(UNIT_GROUPS[unit] ?? [unit])]
}

/** 흔한 단위를 단위 목록(UNITS) 순서로 돌려준다. 단위 목록 밖의 값은 넣지 않는다 */
export function suggestedUnits(
  defaultUnit: string,
  conversionUnits: readonly string[],
  currentUnit: string | null = null,
): Unit[] {
  const set = new Set<string>([
    ...withGroup(defaultUnit),
    ...conversionUnits,
    ...(currentUnit === null ? [] : withGroup(currentUnit)),
  ])
  return UNITS.filter((unit) => set.has(unit))
}
