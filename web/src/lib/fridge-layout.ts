import { getDaysLeft, getExpiryStatus } from "@/lib/expiry";

// 냉장고 안 장면(DESIGN-4 시안 02)에 재료를 놓는 규칙. 시안의 motion-demo/fridge-layout.js를 옮겼다.
// 칸 자리는 시안 그대로다. 채우는 순서(왼쪽부터)와 꼬리표를 다는 기준(냉장고 목록과 같은 0~3일 남음과 지남. getExpiryStatus)은 바꿨다.
// - 한 장은 냉동 3칸, 냉장 11칸. 냉장은 가장 급한 재료부터 눈높이 선반(A) 왼쪽 첫 칸에 앉힌다 (시안은 가운데 칸부터)
// - 지난 재료(expired)는 꼬리표만 단다. 흔들림, 털기 뒤의 빛과 "먼저 쓰기"는 0~3일 남은 재료만이다 (scene-item.tsx, 홈 메모와 같다)
// - 한 장보다 많은 재료는 다음 장에 같은 순서로 이어서 놓는다. 장면을 옆으로 넘겨 본다 (시안은 개수에만 센다)
// - 실온 재료는 실온 칸 장면(layoutRoom, 시안 02-4)에 놓는다. 냉장고 안에는 없다
// 좌표는 시안(390 × 844) 기준이다. 화면에 맞추는 계산은 fridge-scene.tsx가 한다.
// 칸 표의 털기 값(tx, ty, hop, spin, sc, k, du)과 pourTiming()은 털기 움직임(DESIGN-5, globals.css의 fm-pour-*)이 쓴다.

/** 재료 그림 기본 크기 (시안 px) */
export const ITEM_SIZE = 72;

/** 털기: 첫 재료가 떨어지기 시작하는 때와 재료끼리 간격 (ms, 시안 fridge-layout.js의 START, GAP) */
export const POUR_START = 380;
export const POUR_GAP = 48;
/** 털기: 마지막 재료가 멈추고 완료 창이 뜨기까지 (ms) */
export const POUR_SETTLE = 120;

export type Slot = {
  id: string;
  /** 재료 가운데 x */
  cx: number;
  /** 선반 바닥 y. 그림 아래끝이 여기에 닿는다 */
  floor: number;
  /** 털기: 떨어진 자리까지 가로 이동 (시안 px) */
  tx: number;
  /** 털기: 떨어진 자리까지 세로 이동 (시안 px) */
  ty: number;
  /** 털기: 떨어지기 전에 튀어 오르는 높이 (시안 px, 음수가 위) */
  hop: number;
  /** 털기: 떨어지며 도는 각도 (도) */
  spin: number;
  /** 털기: 떨어진 뒤 크기 배율 */
  sc: number;
  /** 겹치는 순서 */
  z: number;
  /** 털기: 떨어지는 순서. 작을수록 먼저다 (아래 칸부터) */
  k: number;
  /** 털기: 떨어지는 데 걸리는 시간 (ms) */
  du: number;
};

export const FREEZER_SLOTS: readonly Slot[] = [
  { id: "F1", cx: 92, floor: 216, tx: 4, ty: 346, hop: -20, spin: -10, sc: 0.875, z: 4, k: 11, du: 873 },
  { id: "F2", cx: 196, floor: 216, tx: -36, ty: 344, hop: -20, spin: 14, sc: 0.878, z: 4, k: 12, du: 872 },
  { id: "F3", cx: 298, floor: 216, tx: -6, ty: 347, hop: -20, spin: -18, sc: 0.891, z: 4, k: 13, du: 874 },
];

// 채우는 순서 = 배열 순서. 눈높이 선반 왼쪽부터 급한 순서대로 오른쪽, 아래 선반으로 이어진다.
// 칸 자리와 털기 값은 시안 표 그대로이고 순서만 다르다 (시안은 A2, A3, A1, A4). 털어서 떨어지는 자리는 급한 순서를 따지지 않는다
export const FRIDGE_SLOTS: readonly Slot[] = [
  // 선반 A (눈높이, 임박·지난 재료가 먼저 앉는 줄)
  { id: "A1", cx: 78, floor: 371, tx: 34, ty: 253, hop: -20, spin: 12, sc: 0.909, z: 7, k: 7, du: 826 },
  { id: "A2", cx: 160, floor: 373, tx: 28, ty: 255, hop: -20, spin: 35, sc: 0.893, z: 7, k: 8, du: 828 },
  { id: "A3", cx: 242, floor: 373, tx: 24, ty: 253, hop: -20, spin: 100, sc: 0.893, z: 7, k: 9, du: 826 },
  { id: "A4", cx: 322, floor: 370, tx: 12, ty: 250, hop: -20, spin: 30, sc: 0.94, z: 6, k: 10, du: 825 },
  // 선반 B
  { id: "B1", cx: 78, floor: 512, tx: 148, ty: 46, hop: -30, spin: 0, sc: 0.875, z: 4, k: 3, du: 723 },
  { id: "B2", cx: 160, floor: 511, tx: -114, ty: 111, hop: -30, spin: 25, sc: 0.897, z: 6, k: 4, du: 756 },
  { id: "B3", cx: 242, floor: 512, tx: -6, ty: 76, hop: -30, spin: -20, sc: 0.912, z: 5, k: 5, du: 738 },
  { id: "B4", cx: 322, floor: 512, tx: 22, ty: 56, hop: -30, spin: 16, sc: 0.855, z: 4, k: 6, du: 728 },
  // 선반 C (맨 아래)
  { id: "C1", cx: 64, floor: 624, tx: 6, ty: -34, hop: -30, spin: 30, sc: 0.919, z: 5, k: 0, du: 717 },
  { id: "C2", cx: 138, floor: 624, tx: 168, ty: -32, hop: -30, spin: -15, sc: 0.909, z: 5, k: 1, du: 716 },
  { id: "C3", cx: 284, floor: 624, tx: -124, ty: -40, hop: -30, spin: 40, sc: 0.769, z: 5, k: 2, du: 720 },
];

// 실온 칸 (시안 02-4). 한 장에 선반 4개 × 4칸. 가로 자리는 냉장 칸과 같고, 바닥은 배경 그림(room.webp)의 선반 앞줄이다.
// 채우는 순서 = 배열 순서. 가장 급한 재료가 맨 위 선반 왼쪽 첫 자리에 오고, 오른쪽으로, 그다음 아래 선반으로 이어진다.
// 털기 값은 시안에 없어서 냉장고 안과 같은 방식으로 정했다: 재료가 맨 아래 선반에 쌓이고, 가장 급한 넷(A)이 맨 앞줄에 왼쪽부터 순서대로 온다.
// 떨어지는 시간(du)은 시안과 같은 700 + |세로 이동| / 2다
export const ROOM_SLOTS: readonly Slot[] = [
  { id: "A1", cx: 78, floor: 217, tx: -6, ty: 433, hop: -20, spin: 12, sc: 0.891, z: 7, k: 12, du: 917 },
  { id: "A2", cx: 160, floor: 217, tx: -4, ty: 431, hop: -20, spin: -14, sc: 0.878, z: 7, k: 13, du: 916 },
  { id: "A3", cx: 242, floor: 217, tx: -2, ty: 433, hop: -20, spin: 20, sc: 0.878, z: 7, k: 14, du: 917 },
  { id: "A4", cx: 322, floor: 217, tx: -2, ty: 431, hop: -20, spin: -10, sc: 0.891, z: 7, k: 15, du: 916 },
  { id: "B1", cx: 78, floor: 369, tx: 36, ty: 238, hop: -20, spin: 24, sc: 0.875, z: 5, k: 8, du: 819 },
  { id: "B2", cx: 160, floor: 369, tx: 38, ty: 239, hop: -20, spin: 16, sc: 0.897, z: 5, k: 9, du: 820 },
  { id: "B3", cx: 242, floor: 369, tx: 39, ty: 237, hop: -20, spin: -18, sc: 0.893, z: 5, k: 10, du: 819 },
  { id: "B4", cx: 322, floor: 369, tx: 14, ty: 238, hop: -20, spin: -15, sc: 0.893, z: 5, k: 11, du: 819 },
  { id: "C1", cx: 78, floor: 511, tx: 0, ty: 54, hop: -30, spin: 30, sc: 0.912, z: 4, k: 4, du: 727 },
  { id: "C2", cx: 160, floor: 511, tx: 0, ty: 55, hop: -30, spin: 18, sc: 0.897, z: 4, k: 5, du: 728 },
  { id: "C3", cx: 242, floor: 511, tx: -2, ty: 54, hop: -30, spin: -20, sc: 0.897, z: 4, k: 6, du: 727 },
  { id: "C4", cx: 322, floor: 511, tx: -6, ty: 55, hop: -30, spin: 34, sc: 0.855, z: 4, k: 7, du: 728 },
  { id: "D1", cx: 78, floor: 651, tx: 26, ty: -63, hop: -30, spin: -12, sc: 0.909, z: 3, k: 0, du: 732 },
  { id: "D2", cx: 160, floor: 651, tx: 30, ty: -61, hop: -30, spin: 25, sc: 0.909, z: 3, k: 1, du: 731 },
  { id: "D3", cx: 242, floor: 651, tx: 26, ty: -62, hop: -30, spin: -18, sc: 0.875, z: 3, k: 2, du: 731 },
  { id: "D4", cx: 322, floor: 651, tx: 18, ty: -61, hop: -30, spin: -10, sc: 0.875, z: 3, k: 3, du: 731 },
];

// 시안 재료 그림 14개의 크기 배율과 기울기 (시안의 CATALOG). 앱의 재료 사진(ingredient-photos.ts)과 같은 그림이다.
// 표에 없는 재료는 배율 1, 기울기 0이다
const ITEM_LOOKS: Readonly<Record<string, { scale: number; rotate: number }>> = {
  두부: { scale: 0.92, rotate: -6 },
  팽이버섯: { scale: 1.17, rotate: -14 },
  애호박: { scale: 1.17, rotate: -30 },
  달걀: { scale: 0.7, rotate: 8 },
  김치: { scale: 1.1, rotate: 0 },
  토마토: { scale: 0.8, rotate: -8 },
  감자: { scale: 0.86, rotate: -12 },
  양파: { scale: 0.92, rotate: 6 },
  시금치: { scale: 1.1, rotate: 10 },
  브로콜리: { scale: 1.05, rotate: -4 },
  // 시안은 1.6배에 45도라 옆으로 누워 떠 보인다. 뿌리가 선반에 닿고 잎이 오른쪽 위를 향하게 세웠다.
  // 더 크게 하면 짧은 화면의 맨 윗줄에서 잎 끝이 위 버튼에 가린다 (윗면 121, fridge-scene.tsx)
  대파: { scale: 1.4, rotate: 10 },
  // 시안의 pork_belly 그림
  돼지고기: { scale: 1.1, rotate: -6 },
  소고기: { scale: 1.03, rotate: 8 },
  멸치: { scale: 0.9, rotate: 0 },
};

/** 냉장고 목록과 같은 순서(소비기한 가까운 순)로 받는 재료 한 줄 */
export type SceneRow = {
  id: number;
  name: string;
  /** 보관 위치 코드 (설계 문서 6-3). "fridge", "freezer"는 냉장고 안, "room"은 실온 칸에 놓는다 */
  storageType: string;
  expiresAt: string | null;
};

export type PlacedItem = SceneRow & {
  slot: Slot;
  /** 그림 왼쪽 위 (시안 좌표) */
  x: number;
  y: number;
  /** 그림 한 변 (정사각형) */
  size: number;
  /** 사진 기울기 (도). 사진이 없어 그리는 원은 기울이지 않는다 */
  rotate: number;
  /** 남은 날. 소비기한을 모르면 null */
  daysLeft: number | null;
  /** 임박(0~3일 남음)이거나 지남. 꼬리표를 단다 */
  urgent: boolean;
  /** 지남. 꼬리표만 달고 흔들리거나 털기 뒤에 빛나지 않는다 */
  expired: boolean;
};

export type FridgeLayout = {
  /** 장마다 놓인 재료. 재료가 없어도 한 장은 있다 */
  pages: PlacedItem[][];
  /** 냉장·냉동 재료 수 (모든 장) */
  fridge: number;
  freezer: number;
};

type JudgedRow = Omit<PlacedItem, "slot" | "x" | "y" | "size" | "rotate">;

function judge(rows: readonly SceneRow[], today: string): JudgedRow[] {
  return rows.map((row) => {
    const status = row.expiresAt === null ? null : getExpiryStatus(row.expiresAt, today);
    return {
      ...row,
      daysLeft: row.expiresAt === null ? null : getDaysLeft(row.expiresAt, today),
      urgent: status !== null && status !== "fresh",
      expired: status === "expired",
    };
  });
}

// 소비기한을 모르는 재료는 맨 뒤 (시안과 같은 9999). 정렬은 같은 값끼리 받은 순서를 지킨다
const days = (item: JudgedRow) => item.daysLeft ?? 9999;
/** 꼬리표를 다는 재료부터, 그다음은 남은 날이 적은 순 */
const byUrgency = (a: JudgedRow, b: JudgedRow) => Number(b.urgent) - Number(a.urgent) || days(a) - days(b);

function place(item: JudgedRow, slot: Slot): PlacedItem {
  const look = ITEM_LOOKS[item.name];
  const size = Math.round(ITEM_SIZE * (look?.scale ?? 1));
  return { ...item, slot, x: Math.round(slot.cx - size / 2), y: slot.floor - size, size, rotate: look?.rotate ?? 0 };
}

/** 냉장고 안에 냉장·냉동 재료를 놓는다. today는 "YYYY-MM-DD" (한국 시간 오늘, getTodayKST) */
export function layoutFridge(rows: readonly SceneRow[], today: string): FridgeLayout {
  const all = judge(rows, today);
  const freezer = all.filter((item) => item.storageType === "freezer").sort((a, b) => days(a) - days(b));
  const fridge = all.filter((item) => item.storageType === "fridge").sort(byUrgency);
  // 장 수는 냉동과 냉장 중 칸이 더 많이 필요한 쪽을 따른다. 다른 쪽은 뒷장의 칸이 빈다
  const pageCount = Math.max(
    1,
    Math.ceil(freezer.length / FREEZER_SLOTS.length),
    Math.ceil(fridge.length / FRIDGE_SLOTS.length),
  );
  const pages = Array.from({ length: pageCount }, (_, page) => [
    ...freezer
      .slice(page * FREEZER_SLOTS.length, (page + 1) * FREEZER_SLOTS.length)
      .map((item, i) => place(item, FREEZER_SLOTS[i])),
    ...fridge
      .slice(page * FRIDGE_SLOTS.length, (page + 1) * FRIDGE_SLOTS.length)
      .map((item, i) => place(item, FRIDGE_SLOTS[i])),
  ]);
  return { pages, fridge: fridge.length, freezer: freezer.length };
}

/** 실온 칸에 실온 재료를 놓는다. 한 장(16칸)보다 많으면 다음 장에 이어서 놓는다. 재료가 없어도 한 장은 있다 */
export function layoutRoom(rows: readonly SceneRow[], today: string): PlacedItem[][] {
  const room = judge(rows, today)
    .filter((item) => item.storageType === "room")
    .sort(byUrgency);
  return Array.from({ length: Math.max(1, Math.ceil(room.length / ROOM_SLOTS.length)) }, (_, page) =>
    room.slice(page * ROOM_SLOTS.length, (page + 1) * ROOM_SLOTS.length).map((item, i) => place(item, ROOM_SLOTS[i])),
  );
}

export type PourTiming = {
  /** 재료마다 떨어지기 시작하는 때 (ms). items와 같은 순서다 */
  delays: number[];
  /** 완료 창을 띄우는 때 (ms). 마지막 재료가 멈추고 POUR_SETTLE 뒤다. 재료가 없으면 0 */
  endAt: number;
};

/**
 * 한 장을 털 때 재료가 떨어지는 순서와 시간 (시안 fridge-layout.js와 같은 계산).
 * 칸의 k가 작은 재료(아래 칸)부터 POUR_START 뒤에 POUR_GAP 간격으로 떨어진다
 */
export function pourTiming(items: readonly PlacedItem[]): PourTiming {
  const delays = new Array<number>(items.length).fill(0);
  items
    .map((item, index) => ({ k: item.slot.k, index }))
    .sort((a, b) => a.k - b.k)
    .forEach(({ index }, rank) => {
      delays[index] = POUR_START + rank * POUR_GAP;
    });
  const last = items.reduce((end, item, index) => Math.max(end, delays[index] + item.slot.du), 0);
  return { delays, endAt: items.length > 0 ? last + POUR_SETTLE : 0 };
}

/**
 * 방금 등록한 재료로 보는 범위 (ms). 등록 화면은 저장을 마치고 /fridge?added=1이나
 * /fridge/room?added=1로 보낸다 (after-register.ts. 직접 입력, 사진·영수증 확인).
 * 직접 입력은 재료를 하나씩 이어서 저장한 뒤 끝낼 수 있어서, 저장한 재료 번호 대신 최근에 넣은 재료를 본다
 */
export const NEW_ITEM_WINDOW_MS = 10 * 60 * 1000;

/** 방금 등록한 재료의 번호. 넣은 때(created_at)가 now부터 NEW_ITEM_WINDOW_MS 안인 재료다. 장면에서 튀어나온다 */
export function recentItemIds<T extends { id: number; created_at: string }>(
  rows: readonly T[],
  now: Date = new Date(),
): Set<number> {
  const since = now.getTime() - NEW_ITEM_WINDOW_MS;
  return new Set(rows.filter((row) => Date.parse(row.created_at) >= since).map((row) => row.id));
}
