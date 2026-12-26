/**
 * 요리 완료 사용량 칸에 처음 넣어 둘 글자 (RECIPE-5).
 * 레시피 양을 재고 단위로 바꾼 값은 소수가 길어진다 (토마토 50g, 1개 150g → 0.333333…개).
 * 그대로 두면 칸을 넘어 잘려 보여서 소수 둘째 자리까지 줄인다 (0.33개).
 * 0.1보다 작으면 처음 나오는 숫자부터 두 자리를 남긴다 (0.004개, 0.014통).
 * 1통이 2500g인 양배추는 0.01통이 25g이라, 둘째 자리까지만 쓰면 35g을 써도 25g만 빠지기 때문이다.
 * 사용자는 칸에서 값을 고칠 수 있고, 저장은 칸에 보이는 값으로 한다.
 */
export function formatCookingAmount(quantity: number | null): string {
  if (quantity === null || !Number.isFinite(quantity) || quantity < 0) return "";
  if (quantity === 0) return "0";
  if (quantity >= 0.1) return String(Math.round(quantity * 100) / 100);
  // 문자열로 자릿수를 정해서 지수 표기(1e-7)가 되지 않게 하고, 끝의 0은 지운다
  const digits = Math.min(20, Math.ceil(-Math.log10(quantity)) + 1);
  return quantity.toFixed(digits).replace(/\.?0+$/, "");
}
