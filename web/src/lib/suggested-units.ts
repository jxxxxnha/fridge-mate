// 재료마다 먼저 보여 줄 흔한 단위. DB를 부르지 않는 순수 함수다. 직접 입력, 인식 결과 확인, 재료 상세가 같이 쓴다.
// 고르기 쉽게 하려는 것이지 막으려는 것이 아니다. 마트에서 바나나를 kg으로, 배를 봉으로 팔기도 하니
// 화면은 이 단위를 먼저 보여 주고 [기타]로 단위 목록(UNITS) 전체를 열어 준다. 저장 서버는 단위 목록 안이면 받는다.
//
// 흔한 단위 (세는 단위를 먼저, 무게와 부피를 그다음에 둔다):
// - 환산표(ingredient_unit_conversions)에 있는 그 재료의 단위: 양배추 통, 대파 대·단, 두부 모
// - 사전 기본 단위. 기본 단위가 개여도 통·포기·대·모가 있으면 개는 [기타]로 보낸다
// - 무게나 부피: 세는 단위가 있으면 g만, 없으면 g·kg이나 ml·L
// - 지금 저장된 단위: 영수증에서 팩·봉으로 들어온 재료도 지금 값이 먼저 보이게 한다

import { UNITS, type Unit } from "@/lib/units"

const MEASURES: readonly Unit[] = ["g", "kg", "ml", "L", "큰술", "작은술", "컵"]
const DISPLAY_ORDER: readonly Unit[] = [...UNITS.filter((unit) => !MEASURES.includes(unit)), ...MEASURES]

/** 이 단위가 있으면 "개"보다 잘 맞는다. 양배추는 1개보다 1통, 대파는 1개보다 1대라고 한다 */
const BETTER_THAN_PIECE: readonly string[] = ["통", "포기", "대", "모"]

/** 흔한 단위를 보여 줄 순서로 돌려준다. 단위 목록 밖의 값은 넣지 않는다 */
export function suggestedUnits(
  defaultUnit: string,
  conversionUnits: readonly string[],
  currentUnit: string | null = null,
): Unit[] {
  const set = new Set<string>(conversionUnits)
  if (defaultUnit === "개") set.add("개")
  if (BETTER_THAN_PIECE.some((unit) => set.has(unit))) set.delete("개")

  if (defaultUnit === "ml") set.add("ml").add("L")
  else set.add("g")
  // 세는 단위가 없는 재료(고기 등)는 kg도 흔하다
  if (defaultUnit === "g" && conversionUnits.length === 0) set.add("kg")

  if (currentUnit !== null) set.add(currentUnit)
  return DISPLAY_ORDER.filter((unit) => set.has(unit))
}

/**
 * 재료를 골랐을 때 미리 골라 둘 단위. 사전 기본 단위이고, 그 단위가 [기타] 안에 있으면 맨 앞 단위다.
 * 양배추(기본 단위 개)는 통, 대파는 대, 감자는 개, 두부는 g이다.
 */
export function initialUnit(defaultUnit: string, conversionUnits: readonly string[]): Unit {
  const units = suggestedUnits(defaultUnit, conversionUnits)
  return units.find((unit) => unit === defaultUnit) ?? units[0]
}
