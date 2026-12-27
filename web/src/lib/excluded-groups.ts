// 못 먹는 재료 묶음 (#285). 해산물처럼 여러 재료를 한 번에 뺀다.
// DB(user_excluded_groups)에는 고른 묶음의 코드와 그 묶음에서 끈 재료의 번호만 저장하고, 묶음에 든 재료는 여기서 정한다.
// 그래서 사전에 생선이 새로 들어왔을 때 여기에 이름만 더하면, 이미 해산물을 고른 사람에게도 그 생선이 빠진다.
// 재료는 사전의 표준 이름(ingredients.name)으로 적는다. 재료 번호는 DB가 만들어서 개발용과 베타용이 다를 수 있다.
// 이름은 사전에서 번호를 찾는 데만 쓴다. 사전에 없는 이름이 있으면 tests/excluded-groups.test.mjs가 실패한다.
// 양념이나 가공식품에 숨은 재료(간장과 햄에 든 밀 등)는 넣지 않는다. 제품마다 성분이 달라 다 맞출 수 없다.

import { toIdList } from "@/lib/ingredient-id-list";

/** 묶음 코드. DB의 user_excluded_groups_group_key_check와 같아야 한다 */
export type ExcludedGroupKey =
  | "seafood"
  | "fish"
  | "crustacean"
  | "shellfish"
  | "cephalopod"
  | "meat"
  | "egg"
  | "dairy"
  | "wheat"
  | "soy"
  | "nut"
  | "sesame"
  | "mushroom"
  | "tomato";

export type ExcludedGroup = {
  key: ExcludedGroupKey;
  name: string;
  /** 묶음에 든 재료의 표준 이름. 한 재료가 여러 묶음에 들 수 있다 (해물육수, 카스텔라 등) */
  members: readonly string[];
};

const FISH = [
  "가다랑어포", "게맛살", "고등어", "대구살", "멸치", "삼치", "연어", "조기", "참치", "가자미",
  "갈치", "광어", "꽁치", "날치알", "도미", "멸치육수", "명란젓", "명태", "아귀", "액젓",
  "앤초비", "어간장", "어묵", "장어", "젓갈", "쯔유", "해물육수", "황태", "흰살생선",
];
const CRUSTACEAN = ["건새우", "게맛살", "꽃게", "새우", "칵테일새우", "새우젓", "젓갈", "해물육수"];
const SHELLFISH = [
  "관자", "굴", "굴소스", "모시조개", "바지락", "전복", "홍합", "골뱅이", "꼬막", "소라",
  "우렁이", "조개", "해물육수",
];
const CEPHALOPOD = ["낙지", "문어", "오징어", "주꾸미", "진미채", "먹물파스타", "오징어먹물", "해물육수"];

export const EXCLUDED_GROUPS: readonly ExcludedGroup[] = [
  // 소분류 네 개에 멍게를 더한 것. 김, 미역 같은 해조류는 넣지 않는다
  {
    key: "seafood",
    name: "해산물",
    members: [...new Set([...FISH, ...CRUSTACEAN, ...SHELLFISH, ...CEPHALOPOD, "멍게"])],
  },
  { key: "fish", name: "생선", members: FISH },
  { key: "crustacean", name: "갑각류(새우·게)", members: CRUSTACEAN },
  { key: "shellfish", name: "조개류", members: SHELLFISH },
  { key: "cephalopod", name: "오징어·문어", members: CEPHALOPOD },
  {
    key: "meat",
    name: "고기",
    members: [
      "닭가슴살", "닭고기", "닭다리살", "돼지고기", "베이컨", "소고기", "소시지", "오리고기", "햄", "닭육수",
      "돼지머리", "사골육수", "양고기", "족발",
    ],
  },
  { key: "egg", name: "달걀", members: ["달걀", "달걀노른자", "달걀흰자", "마요네즈", "메추리알", "카스텔라"] },
  {
    key: "dairy",
    name: "유제품",
    members: [
      "모짜렐라치즈", "무염버터", "버터", "생크림", "요거트", "우유", "치즈", "크림치즈", "파마산치즈", "바질페스토",
      "분유", "사워크림", "아이스크림", "연유", "크림소스", "화이트 초콜릿",
    ],
  },
  {
    key: "wheat",
    name: "밀",
    members: [
      "강력분", "라면", "메밀국수", "밀가루", "박력분", "부침가루", "빵가루", "소면", "스파게티면", "식빵",
      "중력분", "튀김가루", "또띠아", "만두피", "먹물파스타", "빵", "우동면", "쫄면", "춘권피", "카스텔라",
      "칼국수면", "쿠스쿠스", "중화면", "만두",
    ],
  },
  {
    key: "soy",
    name: "콩·두부",
    members: [
      "검은콩", "두부", "두유", "순두부", "연두부", "콩가루", "콩나물", "낫토", "두부면", "미숫가루",
      "유부", "청국장", "콩", "콩고기", "콩비지",
    ],
  },
  // 밤과 은행은 넣지 않는다
  {
    key: "nut",
    name: "견과류",
    members: ["견과류", "땅콩", "아몬드", "잣", "캐슈넛", "호두", "땅콩버터", "바질페스토", "아몬드우유"],
  },
  { key: "sesame", name: "깨", members: ["깨", "들기름", "들깨", "들깨가루", "참기름", "흑임자"] },
  {
    key: "mushroom",
    name: "버섯",
    members: [
      "건표고버섯", "느타리버섯", "만가닥버섯", "새송이버섯", "양송이버섯", "팽이버섯", "표고버섯",
      "노루궁뎅이버섯", "목이버섯",
    ],
  },
  { key: "tomato", name: "토마토", members: ["방울토마토", "케첩", "토마토", "토마토페이스트", "토마토소스"] },
];

/** 해산물을 나눈 소분류. 해산물 칸을 누르면 전체와 이 넷 가운데 고른다 */
export const SEAFOOD_PARTS: readonly ExcludedGroupKey[] = ["fish", "crustacean", "shellfish", "cephalopod"];

/** 고르는 화면의 묶음 아홉 칸. 적은 순서대로 한 줄에 세 개씩 보인다. 사진은 그 이름의 재료 사진을 쓴다. 나머지 묶음은 검색으로 찾는다 */
export const EXCLUDED_GROUP_GRID: readonly { key: ExcludedGroupKey; photoName: string }[] = [
  { key: "seafood", photoName: "새우" },
  { key: "meat", photoName: "소고기" },
  { key: "egg", photoName: "달걀" },
  { key: "dairy", photoName: "우유" },
  { key: "wheat", photoName: "밀가루" },
  { key: "soy", photoName: "두부" },
  { key: "nut", photoName: "견과류" },
  { key: "sesame", photoName: "깨" },
  { key: "mushroom", photoName: "표고버섯" },
];

const GROUP_BY_KEY = new Map<string, ExcludedGroup>(EXCLUDED_GROUPS.map((group) => [group.key, group]));

/** DB에서 읽은 고른 묶음 한 줄 (user_excluded_groups) */
export type ExcludedGroupRow = {
  group_key: string;
  /** 이 묶음에서 끈 재료의 사전 번호 */
  off_ingredient_ids: readonly number[];
};

/**
 * 하나씩 고른 재료와 고른 묶음을 합쳐서, 실제로 뺄 재료의 사전 번호를 돌려준다. 같은 번호는 한 번만 넣는다.
 * 묶음에서 끈 재료도 하나씩 골랐거나 다른 묶음에 들어 있으면 빠진다. 알레르기일 수 있어서 빼는 쪽을 따른다.
 */
export function resolveExcludedIds(
  pickedIds: readonly number[],
  groups: readonly ExcludedGroupRow[],
  ingredients: readonly { id: number; name: string }[],
): number[] {
  const excluded = new Set(pickedIds);
  for (const { group_key, off_ingredient_ids } of groups) {
    const group = GROUP_BY_KEY.get(group_key);
    if (!group) {
      // DB가 받는 코드와 이 목록이 어긋난 것이다. 이 묶음의 재료가 빠지지 않으므로 기록을 남긴다
      console.error("못 먹는 재료 묶음: 모르는 코드", group_key);
      continue;
    }
    const members = new Set(group.members);
    const off = new Set(off_ingredient_ids);
    for (const { id, name } of ingredients) {
      if (members.has(name) && !off.has(id)) excluded.add(id);
    }
  }
  return [...excluded];
}

export function getExcludedGroup(key: string): ExcludedGroup | undefined {
  return GROUP_BY_KEY.get(key);
}

/** 묶음에 든 재료 중 현재 사전에서 고를 수 있는 것만 사전 순서대로 돌려준다 */
export function groupMembers<Item extends { name: string }>(group: ExcludedGroup, ingredients: readonly Item[]): Item[] {
  const names = new Set(group.members);
  return ingredients.filter((item) => names.has(item.name));
}

/** 저장된 묶음을 위 목록의 순서로 놓는다. DB는 순서를 정해 주지 않는다 */
export function sortExcludedGroups<Row extends ExcludedGroupRow>(rows: readonly Row[]): Row[] {
  const order = [...GROUP_BY_KEY.keys()];
  return [...rows].sort((a, b) => order.indexOf(a.group_key) - order.indexOf(b.group_key));
}

/** 고른 묶음과 묶음에서 끈 재료가 모두 같은지. 순서는 보지 않는다 */
export function hasSameGroups(a: readonly ExcludedGroupRow[], b: readonly ExcludedGroupRow[]): boolean {
  return a.length === b.length && a.every((row) => b.some((other) => isSameGroup(row, other)));
}

export function isSameGroup(a: ExcludedGroupRow, b: ExcludedGroupRow): boolean {
  return (
    a.group_key === b.group_key &&
    a.off_ingredient_ids.length === b.off_ingredient_ids.length &&
    a.off_ingredient_ids.every((id) => b.off_ingredient_ids.includes(id))
  );
}

/** 화면이 보낸 고른 묶음을 거른다 (온보딩, 재료 설정). 모르는 코드, 두 번 든 묶음, 틀린 번호가 하나라도 있으면 null */
export function toExcludedGroupRows(value: unknown): { group_key: string; off_ingredient_ids: number[] }[] | null {
  if (!Array.isArray(value)) return null;
  const rows = [];
  for (const item of value) {
    const off = toIdList(item?.off_ingredient_ids);
    if (!off) return null;
    rows.push({ group_key: item.group_key, off_ingredient_ids: off });
  }
  return toExcludedGroupKeys(rows.map((row) => row.group_key)) && rows;
}

/** 화면이 보낸 묶음 코드 목록을 거른다. 모르는 코드나 같은 코드가 있으면 null */
export function toExcludedGroupKeys(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.every((key) => GROUP_BY_KEY.has(key))) return null;
  return new Set(value).size === value.length ? value : null;
}
