// 설계 문서 6-2, CALC-2 Issue, DATA-2 샘플 레시피 50개, DATA-5 환산표에서 확인한 단위.
// 등록 화면의 허용 단위를 정할 때 이 목록을 함께 확인하고 필요하면 늘린다.
// 환산표에 없는 재료별 단위는 목록에 있어도 기본 단위로 바꿀 수 없다.
// 통과 포기는 사용자가 화면에서만 고른다. 영수증·사진 인식은 이 두 단위로 답하지 않는다 (#302).
export const UNITS = [
  "개", "g", "ml", "kg", "L", "큰술", "작은술", "컵", "통", "포기", "대", "단", "쪽", "모", "팩", "봉", "장", "마리",
] as const;

export type Unit = (typeof UNITS)[number];
export type BaseUnit = "개" | "g" | "ml";

export type UnitConversion = {
  ingredient_id: number;
  unit: string;
  amount: number;
  base_unit: "g" | "ml";
};

/** 한 재료의 환산표 행. 재료가 정해진 화면에서는 ingredient_id 없이 넘긴다 */
export type UnitWeight = Omit<UnitConversion, "ingredient_id" | "base_unit"> & { base_unit: string };

export type Amount = {
  ingredientId: number;
  quantity: number | null;
  unit: string | null;
};

export type ConversionResult =
  | { status: "converted"; quantity: number; unit: BaseUnit }
  | { status: "no_quantity" }
  | { status: "unconvertible" };

const FIXED_CONVERSIONS: Partial<Record<Unit, { factor: number; unit: BaseUnit }>> = {
  kg: { factor: 1000, unit: "g" },
  L: { factor: 1000, unit: "ml" },
  큰술: { factor: 15, unit: "ml" },
  작은술: { factor: 5, unit: "ml" },
  컵: { factor: 200, unit: "ml" },
};

export function convertToBase(
  amount: Amount,
  conversions: readonly UnitConversion[],
): ConversionResult {
  if (amount.quantity == null) return { status: "no_quantity" };
  if (!Number.isFinite(amount.quantity) || !UNITS.includes(amount.unit as Unit)) {
    return { status: "unconvertible" };
  }

  if (amount.unit === "g" || amount.unit === "ml") {
    return { status: "converted", quantity: amount.quantity, unit: amount.unit };
  }

  const fixed = FIXED_CONVERSIONS[amount.unit as Unit];
  if (fixed) {
    return {
      status: "converted",
      quantity: amount.quantity * fixed.factor,
      unit: fixed.unit,
    };
  }

  const match = conversions.find(
    (row) => row.ingredient_id === amount.ingredientId && row.unit === amount.unit,
  );
  if (!match && amount.unit === "개") {
    return { status: "converted", quantity: amount.quantity, unit: "개" };
  }
  if (!match || !Number.isFinite(match.amount) || match.amount <= 0) {
    return { status: "unconvertible" };
  }
  return {
    status: "converted",
    quantity: amount.quantity * match.amount,
    unit: match.base_unit,
  };
}

export type ComparisonResult = "sufficient" | "insufficient" | "incomparable";

export function compareAmounts(
  required: Amount,
  available: Amount,
  conversions: readonly UnitConversion[],
): ComparisonResult {
  if (required.ingredientId !== available.ingredientId) return "incomparable";

  const needed = convertToBase(required, conversions);
  const held = convertToBase(available, conversions);
  if (needed.status !== "converted" || held.status !== "converted") {
    return "incomparable";
  }
  if (needed.unit !== held.unit) return "incomparable";
  return held.quantity >= needed.quantity ? "sufficient" : "insufficient";
}

/** 크기마다 무게가 많이 달라서, 고르면 g으로 바꾼 어림값을 같이 보여 주는 단위 */
const ROUGH_UNITS: readonly string[] = ["통", "포기"];

/**
 * 통·포기로 넣은 수량을 g으로 바꾼 어림값: 2500g인 양배추 0.5통이면 "약 1,250g".
 * 다른 단위이거나 환산값이 없거나 수량이 0보다 큰 숫자가 아니면 null.
 */
export function roughWeight(
  quantity: number,
  unit: string | null,
  weights: readonly UnitWeight[],
): string | null {
  if (unit === null || !ROUGH_UNITS.includes(unit)) return null;
  const match = weights.find((row) => row.unit === unit);
  if (!match || !Number.isFinite(quantity) || quantity <= 0) return null;
  const weight = quantity * match.amount;
  // 10g보다 가벼우면 소수 첫째 자리까지 쓴다. 그래도 0이면 보여 줄 것이 없다
  const rounded = weight >= 10 ? Math.round(weight) : Math.round(weight * 10) / 10;
  return rounded > 0 ? `약 ${rounded.toLocaleString("en-US")}${match.base_unit}` : null;
}
