// 냉장고 안과 실온 칸 장면(fridge-scene.tsx)의 시안 좌표(390 × 844)를 지금 화면에 맞춘 길이로 바꾼다. FridgeScene 안에서만 쓴다.

/** 가로 위치. 장면 가운데(195)에서 잰다 */
export function sx(n: number): string {
  return `calc(50% + var(--su) * ${n - 195})`;
}

/** 세로 위치 */
export function sy(n: number): string {
  return `calc(var(--st) + var(--sv) * ${n})`;
}

/** 크기 (재료 그림, 글자) */
export function ss(n: number): string {
  return `calc(var(--sv) * ${n})`;
}
