// 홈 "오늘 먹을 것" 메모(today-memo.tsx) 한 줄의 재료 이름 글자 크기.
// 이름은 말줄임하지 않는다. 남은 날과 한 줄에 들어가지 않으면 그 줄만 14px까지 줄여 한 줄에 넣는다.
// 14px로도 안 들어가면 16px로 두고, 남은 날이 다음 줄 오른쪽으로 내려간다 (today-memo.tsx의 flex-wrap).
// 서버에서 글자 수로 정한다. 화면에서 재서 바꾸면 메모가 뜬 뒤 글자 크기와 메모 길이가 한 번 더 바뀌어 흔들린다.
// 크기는 시안 좌표(px)다. 화면 크기에 맞춘 비율(u)은 쓰는 쪽에서 곱한다.

/** 이름 기본 크기 */
export const NAME_SIZE = 16;
/** 줄일 수 있는 가장 작은 크기. 다른 줄과 크게 달라 보이지 않을 만큼만 줄인다 */
export const NAME_MIN_SIZE = 14;
/** 남은 날 글자 크기 */
const LABEL_SIZE = 13;

// 메모 폭 178에서 양쪽 여백 16을 뺀 줄 폭, 이름과 남은 날 사이
const ROW_WIDTH = 146;
const GAP = 8;
// 반올림이나 화면 크기에 따른 작은 차이로 넘치지 않게 남겨 두는 폭
const SLACK = 1;

// SUITE 굵게(700) 16px에서 잰 폭 (메모 안에서 잰 값). 한글은 글자마다 폭이 같다.
// 사전 재료 이름은 한글과 띄어쓰기뿐이다. 남은 날의 숫자는 같은 폭 숫자(tabular-nums)다.
// 그 밖의 글자는 넉넉하게 한글 폭으로 센다. 글꼴, 메모 폭, 글자 크기를 바꾸면 다시 잰다
const EDGE = 0.7;
const HANGUL = 13.76;
const SPACE = 3.66;
const DIGIT = 9.88;

/** 한 줄로 썼을 때의 폭 (시안 px) */
export function textWidth(text: string, size: number): number {
  let width = EDGE;
  for (const char of text) width += char === " " ? SPACE : /[0-9]/.test(char) ? DIGIT : HANGUL;
  return (width * size) / NAME_SIZE;
}

/** 메모 한 줄의 이름 글자 크기 (시안 px, 소수 첫째 자리까지) */
export function memoNameSize(name: string, label: string): number {
  const room = ROW_WIDTH - GAP - textWidth(label, LABEL_SIZE) - SLACK;
  const width = textWidth(name, NAME_SIZE);
  if (width <= room) return NAME_SIZE;
  const size = Math.floor(((NAME_SIZE * room) / width) * 10) / 10;
  return size >= NAME_MIN_SIZE ? size : NAME_SIZE;
}
