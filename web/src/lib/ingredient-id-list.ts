/** 사전은 수백 개 안쪽이다. 이보다 많이 오면 화면이 보낸 값이 아니다 */
const MAX_IDS = 1000;

/**
 * 화면이 보낸 재료 번호 목록을 거른다 (온보딩, 재료 설정).
 * 화면이 보낸 값은 믿지 않는다. 양의 정수 배열만 받고, 겹치는 번호는 하나로 줄인다. 양식이 틀리면 null
 */
export function toIdList(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length > MAX_IDS) return null;
  if (!value.every((id) => Number.isSafeInteger(id) && id > 0)) return null;
  return [...new Set(value as number[])];
}
