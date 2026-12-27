// 레시피 상세(시안 09)와 사용량 확인 창(시안 09-2)의 수량 표기와 [−] [+] 계산.

/** 무게와 부피는 분수로 쓰지 않는다 (0.5L을 ½L로 적지 않는다) */
const METRIC_UNITS = new Set(["g", "ml", "kg", "L"]);
const FRACTIONS = [
  [0.25, "¼"],
  [0.5, "½"],
  [0.75, "¾"],
] as const;
/** 재고 계산(complete_cooking)과 같은 소수 여섯 자리. 이보다 작은 차이는 같은 값으로 본다 */
const PRECISION = 1e6;

export function roundAmount(quantity: number): number {
  return Math.round(quantity * PRECISION) / PRECISION;
}

/**
 * 사용량 칸에 처음 넣어 둘 글자이자, 숫자를 눌러 직접 고칠 때 보이는 글자 (RECIPE-5).
 * 레시피 양을 재고 단위로 바꾼 값은 소수가 길어진다 (토마토 50g, 1개 150g → 0.333333…개).
 * 그대로 두면 칸을 넘어 잘려 보여서 소수 둘째 자리까지 줄인다 (0.33개).
 * 0.1보다 작으면 처음 나오는 숫자부터 두 자리를 남긴다 (0.004개, 0.014통).
 * 1통이 2500g인 양배추는 0.01통이 25g이라, 둘째 자리까지만 쓰면 35g을 써도 25g만 빠지기 때문이다.
 */
export function formatCookingAmount(quantity: number | null): string {
  if (quantity === null || !Number.isFinite(quantity) || quantity < 0) return "";
  if (quantity === 0) return "0";
  if (quantity >= 0.1) return String(Math.round(quantity * 100) / 100);
  // 문자열로 자릿수를 정해서 지수 표기(1e-7)가 되지 않게 하고, 끝의 0은 지운다
  const digits = Math.min(20, Math.ceil(-Math.log10(quantity)) + 1);
  return quantity.toFixed(digits).replace(/\.?0+$/, "");
}

/** 화면에 보이는 수량. 개, 모, 큰술처럼 세는 단위가 ¼, ½, ¾로 딱 떨어지면 분수로 쓴다 (1½개). 나머지는 formatCookingAmount의 글자 그대로 */
export function formatAmount(quantity: number, unit: string): string {
  if (!METRIC_UNITS.has(unit)) {
    const whole = Math.floor(quantity);
    const fraction = FRACTIONS.find(([value]) => Math.abs(quantity - whole - value) < 0.001);
    if (fraction) return `${whole || ""}${fraction[1]}${unit}`;
  }
  return `${formatCookingAmount(quantity)}${unit}`;
}

/** [−] [+]를 한 번 눌렀을 때 움직이는 양. quantity는 레시피 기준 양이다 */
export function cookingStep(quantity: number, unit: string): number {
  switch (unit) {
    case "g":
    case "ml":
      return quantity >= 100 ? 50 : quantity >= 20 ? 10 : 1;
    case "kg":
    case "L":
      return 0.1;
    case "마리":
    case "장":
    case "쪽":
      return 1;
    case "컵":
    case "큰술":
    case "작은술":
      return 0.5;
    default:
      // 개, 모, 통, 포기, 단, 대. ¼개처럼 적게 쓰는 레시피는 더 잘게 움직인다
      return quantity < 0.5 ? 0.25 : 0.5;
  }
}

/**
 * [−] [+]를 누른 뒤의 양. 0과 보유량 사이에서만 움직인다.
 * 0.33개나 137g처럼 어중간한 값에서 누르면 가까운 눈금(½개, 150g)으로 간다
 */
export function stepAmount(value: number, direction: 1 | -1, step: number, held: number): number {
  const position = roundAmount(value / step);
  const next = direction === 1 ? Math.floor(position) + 1 : Math.ceil(position) - 1;
  return Math.min(held, Math.max(0, roundAmount(next * step)));
}

/** 직접 넣은 글자를 양으로 바꾼다. 보유량보다 많으면 보유량으로 줄이고, 숫자가 아니면 null (전의 값을 그대로 둔다) */
export function parseUsage(text: string, held: number): number | null {
  const compact = text.replace(/\s/g, "");
  // 1,000은 천 단위 쉼표, 1,5는 소수점으로 본다 (소수점 자리에 쉼표가 나오는 키보드가 있다)
  const plain = /^\d+,\d{1,2}$/.test(compact) ? compact.replace(",", ".") : compact.replaceAll(",", "");
  if (!/^(\d+\.?\d*|\.\d+)$/.test(plain)) return null;
  return Math.min(held, roundAmount(Number(plain)));
}

/** 요리 완료로 보내는 재료 한 줄 (설계 문서 6-2) */
export type CompletionItem =
  | { ingredient_id: number; mode: "all" }
  | { ingredient_id: number; mode: "quantity"; quantity: number; unit: string };

/**
 * 창에서 고른 사용량을 요리 완료로 보낼 값으로 바꾼다. 안 쓰면 null이다.
 * 보유량을 다 써도 양으로 보낸다. "전부"는 저장하는 순간의 재고를 모두 지워서,
 * 창을 연 뒤에 새로 넣은 재료까지 사라진다. "전부"는 단위를 바꿀 수 없는 재료에만 쓴다
 */
export function completionItem(
  item: { ingredientId: number; mode: "all" } | { ingredientId: number; mode: "quantity"; held: number; unit: string },
  used: number,
): CompletionItem | null {
  if (used <= 0) return null;
  if (item.mode === "all") return { ingredient_id: item.ingredientId, mode: "all" };
  return { ingredient_id: item.ingredientId, mode: "quantity", quantity: Math.min(used, item.held), unit: item.unit };
}

/**
 * 이만큼 쓰면 다 쓰게 되는 재고 줄 수. 냉털 티켓의 `냉털 성공 +N`과 같은 수가 나와야 한다.
 * complete_cooking과 똑같이 소비기한이 빠른 줄부터 뺀다. stocks는 그 순서의 줄별 양이다
 */
export function countUsedUp(stocks: readonly number[], used: number): number {
  let remaining = used;
  let count = 0;
  for (const stock of stocks) {
    if (remaining <= 0) break;
    const taken = Math.min(stock, remaining);
    if (roundAmount(stock - taken) <= 0) count += 1;
    remaining = roundAmount(remaining - taken);
  }
  return count;
}
