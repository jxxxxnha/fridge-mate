// 설계 문서 6-2, CALC-2 Issue, DATA-2 샘플 레시피 50개, DATA-5 환산표에서 확인한 단위.
// 등록 화면의 허용 단위를 정할 때 이 목록을 함께 확인하고 필요하면 늘린다.
// 환산표에 없는 재료별 단위는 목록에 있어도 기본 단위로 바꿀 수 없다.
export const UNITS = [
  "개", "g", "ml", "kg", "L", "큰술", "작은술", "컵", "단", "대", "쪽", "모", "팩", "봉", "장", "마리",
] as const;

export type Unit = (typeof UNITS)[number];
export type BaseUnit = "개" | "g" | "ml";

export type UnitConversion = {
  ingredient_id: number;
  unit: string;
  amount: number;
  base_unit: "g" | "ml";
};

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
