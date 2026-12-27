// 홈 "장보기 목록" 포스트잇(shopping-note.tsx) 한 칸의 재료 이름 글자 크기 (시안 px).
// 이름은 말줄임하지 않는다. 한 줄에 안 들어가면 그 칸만 14px까지 줄이고, 그래도 안 들어가면 13px로 두 줄에 쓴다.
// 한 칸 높이(30)에 13px 두 줄이 들어가서 포스트잇 길이가 바뀌지 않는다.
import { textWidth } from "./memo-name-size";

/** 포스트잇 폭 211에서 양쪽 여백 14와 두 열 사이 14를 뺀 절반 */
export const CELL_WIDTH = (211 - 14 * 2 - 14) / 2;

const NAME_SIZE = 16;
const NAME_MIN_SIZE = 14;
const TWO_LINE_SIZE = 13;
// 반올림이나 화면 크기에 따른 작은 차이로 넘치지 않게 남겨 두는 폭
const SLACK = 1;

export function noteNameSize(name: string): { size: number; twoLines: boolean } {
  const room = CELL_WIDTH - SLACK;
  const width = textWidth(name, NAME_SIZE);
  const size = width <= room ? NAME_SIZE : Math.floor(((NAME_SIZE * room) / width) * 10) / 10;
  return size >= NAME_MIN_SIZE ? { size, twoLines: false } : { size: TWO_LINE_SIZE, twoLines: true };
}
