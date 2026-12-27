// 홈 냉장고 문의 메모와 폴라로이드 위에 붙는 자석을 날마다 바꾼다 (DESIGN-4).
// 시안의 docs/design/fridge-recipe/motion-demo/daily-magnets.js를 바탕으로, 두 자석 중 하나는 알파벳, 하나는 과일·채소가 되게 바꿨다
// (docs/design/README.md "시안과 다르게 정한 것"). DB를 부르지 않고 서버·DB에 저장하지도 않는다.
//
// - 숫자 자석은 날짜에만 쓴다. 대문자 자석은 없다
// - 하루에 알파벳 소문자(26개) 하나와 과일·채소(23개) 하나를 붙인다. 어느 쪽에 알파벳이 붙을지는 날마다 정한다
// - 장보기 목록 포스트잇에는 또 다른 알파벳을 붙인다 (시안 v7)
// - 같은 날에는 몇 번을 열어도 같은 자석이다. 날짜가 바뀌면 바뀐다
// - 어제와 오늘 자석이 겹치지 않는다
// - 사람마다 순서가 다르다 (같은 날 다른 사람과 다른 자석)
// - 기울기도 날마다 ±12° 안에서 바뀐다

export const LETTERS = "abcdefghijklmnopqrstuvwxyz".split("")
export const PRODUCE = [
  "apple", "banana", "broccoli", "carrot", "cherry", "corn", "cucumber", "eggplant", "grape",
  "green_pepper", "mangosteen", "mushroom", "mushroom_red", "napa_cabbage", "peach", "pear",
  "radish", "raspberry", "red_pepper", "strawberry", "tomato", "watermelon", "yellow_pepper",
]

export type Magnet = {
  kind: "letter" | "produce"
  name: string
  /** web/public/design/magnets/ 아래 파일 경로 */
  file: string
}

export type PlacedMagnet = Magnet & {
  /** 기울기(도). -12 ~ 12 */
  rotate: number
}

export type DailyMagnets = {
  /** 왼쪽 "오늘 먹을 것" 메모 */
  memo: PlacedMagnet
  /** 오른쪽 폴라로이드 */
  polaroid: PlacedMagnet
  /** 위쪽 "장보기 목록" 포스트잇. 늘 알파벳이다 */
  shopping: PlacedMagnet
}

const LETTER_MAGNETS = LETTERS.map((name): Magnet => ({ kind: "letter", name, file: `letters/${name}.webp` }))
const PRODUCE_MAGNETS = PRODUCE.map((name): Magnet => ({ kind: "produce", name, file: `produce/${name}.webp` }))

/** 고를 수 있는 자석 49개 (시안과 같다) */
export const POOL: readonly Magnet[] = [...LETTER_MAGNETS, ...PRODUCE_MAGNETS]

const TILT = 12

// FNV-1a 32bit
function hash(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

// mulberry32. 같은 seed면 같은 0~1 수열이 나온다
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffled<T>(list: readonly T[], seed: number): T[] {
  const random = rng(seed)
  const out = list.slice()
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const temp = out[i]
    out[i] = out[j]
    out[j] = temp
  }
  return out
}

// "YYYY-MM-DD" → 1970-01-01부터 며칠째. 시간대와 상관없이 날짜 글자만 본다
function dayNumber(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number)
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000)
}

// 사람마다 한 번 섞은 순서에서 그날 차례의 자석. 하루에 한 칸씩 넘겨서 어제와 오늘이 겹치지 않는다
function pickOfDay(list: readonly Magnet[], key: string, day: number): Magnet {
  const order = shuffled(list, hash(key))
  return order[((day % order.length) + order.length) % order.length]
}

/**
 * 그날의 자석 세 개. 메모와 폴라로이드는 하나는 알파벳, 하나는 과일·채소이고, 장보기 목록은 다른 알파벳이다.
 *
 *   const magnets = dailyMagnets(getTodayKST(), { userId: user.id })
 *   <Image src={`/design/magnets/${magnets.memo.file}`} style={{ transform: `rotate(${magnets.memo.rotate}deg)` }} />
 *
 * 날짜는 원본과 달리 기기 시간이 아니라 한국 시간 오늘(getTodayKST)을 넘긴다. 화면을 서버에서 그리기 때문이다.
 */
export function dailyMagnets(iso: string, { userId = "" }: { userId?: string } = {}): DailyMagnets {
  const day = dayNumber(iso)
  const letter = pickOfDay(LETTER_MAGNETS, `letters|${userId}`, day)
  const produce = pickOfDay(PRODUCE_MAGNETS, `produce|${userId}`, day)
  // 같은 순서에서 절반 뒤의 알파벳이라 오늘과 어제의 다른 자석과 겹치지 않는다
  const shopping = pickOfDay(LETTER_MAGNETS, `letters|${userId}`, day + LETTERS.length / 2)
  const random = rng(hash(`day|${iso}|${userId}`))
  // 알파벳이 메모에 붙을지 폴라로이드에 붙을지를 먼저 정하고, 이어서 memo, polaroid, shopping 순서로 기울기를 뽑는다
  const [memo, polaroid] = random() < 0.5 ? [letter, produce] : [produce, letter]
  // + 0은 -0을 0으로 바꾼다
  const tilt = () => Math.round((random() * 2 - 1) * TILT) + 0
  return {
    memo: { ...memo, rotate: tilt() },
    polaroid: { ...polaroid, rotate: tilt() },
    shopping: { ...shopping, rotate: tilt() },
  }
}
