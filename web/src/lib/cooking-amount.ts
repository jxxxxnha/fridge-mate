/**
 * 요리 완료 사용량 칸에 처음 넣어 둘 글자 (RECIPE-5).
 * 레시피 양을 재고 단위로 바꾼 값은 소수가 길어진다 (토마토 50g, 1개 150g → 0.333333…개).
 * 그대로 두면 칸을 넘어 잘려 보여서 소수 둘째 자리까지 줄인다 (0.33개).
 * 둘째 자리에서 0이 되는 아주 작은 양은 0으로 만들지 않고 처음 나오는 숫자 하나를 남긴다 (0.004개).
 * 사용자는 칸에서 값을 고칠 수 있고, 저장은 칸에 보이는 값으로 한다.
 */
export function formatCookingAmount(quantity: number | null): string {
  if (quantity === null || !Number.isFinite(quantity) || quantity < 0) return "";
  if (quantity === 0) return "0";
  const rounded = Math.round(quantity * 100) / 100;
  if (rounded > 0) return String(rounded);
  // 0.01보다 작은 양. 문자열로 자릿수를 정해서 지수 표기(1e-7)가 되지 않게 하고, 끝의 0은 지운다
  const digits = Math.min(20, Math.ceil(-Math.log10(quantity)));
  return quantity.toFixed(digits).replace(/\.?0+$/, "");
}
