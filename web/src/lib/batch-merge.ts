// 같은 재료 묶음에 쌓기 (같은 재료 묶음 규칙 5-1). DB를 부르지 않는 순수 함수만 둔다.
// 영수증·사진 확인 화면에서 [음식 N개 냉장고에 넣기]를 누르면, 저장 서버(api/recognitions/save)가 넣을 재료마다
// 냉장고에 이미 있는 묶음 중 더할 수 있는 것을 찾는다(findMergeTarget). 찾은 재료만 "이미 있는 재료" 창으로 묻는다.
// 실제로 더하는 것은 DB 함수 save_recognition이 한다 (마이그레이션 20261228200000_merge_inventory_batches.sql).
//
// 묻는 때 (디자인 담당 결정 2026-12-27)
// - 같은 곳(냉장·냉동·실온), 같은 재료, 같은 단위이고 기한이 지나지 않은 묶음이 있을 때만. 단위가 다르면 더할 수 없어 묻지 않고 새 묶음이다
// - 수량을 모르는 묶음에는 더하지 않는다. 더하면 합친 양도 모르게 된다 (수량 없이 등록하는 기능 #344가 들어올 때를 미리 막는다)
// - 새 재료의 소비기한이 있으면: 소비기한이 같은 묶음이 있을 때만 묻는다. 다르면 묻지 않고 새 묶음이다
// - 새 재료의 소비기한을 모르면: 소비기한을 모르는 묶음, 없으면 소비기한이 가장 가까운 묶음을 보여 주고 묻는다
// 직접 입력은 창이 없다. 같은 소비기한의 묶음에만 DB 함수 save_manual_entry가 바로 더한다

/** 냉장고에 있는 묶음 하나 (inventory의 있음 상태 줄) */
export type ExistingBatch = {
  id: number;
  ingredient_id: number;
  storage_type: string;
  unit: string;
  /** 수량을 모르면 null (#344) */
  quantity: number | null;
  expires_at: string | null;
};

/** 새로 넣을 재료 하나. 저장할 단위로 바꾼 뒤의 값이다 (kg → g, 포장 용량을 곱한 양) */
export type IncomingBatch = {
  ingredient_id: number;
  storage_type: string;
  unit: string;
  quantity: number;
  expires_at: string | null;
};

/** "이미 있는 재료" 창에서 물을 재료 하나 */
export type ExistingMatch = {
  /** 저장 요청 items 안의 순서 */
  index: number;
  /** 더할 묶음. 수량을 모르는 묶음은 고르지 않으므로 수량이 있다 */
  batch: { id: number; quantity: number; unit: string; expires_at: string | null };
  /** 새로 넣는 양 */
  incoming: Pick<IncomingBatch, "quantity" | "unit" | "expires_at">;
};

/** 창에서 고른 것. merge_into가 묶음 번호면 [기존 재료에 더하기], null이면 [다른 소비기한으로 저장] */
export type MergeChoice = { index: number; merge_into: number | null };

/** 더할 수 있는 묶음. 없으면 null. today는 "YYYY-MM-DD" (한국 시간 오늘) */
export function findMergeTarget(
  incoming: IncomingBatch,
  existing: readonly ExistingBatch[],
  today: string,
): (ExistingBatch & { quantity: number }) | null {
  const candidates = existing.filter(
    (batch): batch is ExistingBatch & { quantity: number } =>
      typeof batch.quantity === "number" &&
      batch.ingredient_id === incoming.ingredient_id &&
      batch.storage_type === incoming.storage_type &&
      batch.unit === incoming.unit &&
      // 소비기한 당일(오늘까지)은 지나지 않은 것이다. "YYYY-MM-DD"끼리는 글자 비교가 날짜 비교와 같다
      (batch.expires_at === null || batch.expires_at >= today),
  );
  if (incoming.expires_at !== null) {
    return candidates.find((batch) => batch.expires_at === incoming.expires_at) ?? null;
  }
  const unknown = candidates.find((batch) => batch.expires_at === null);
  if (unknown) return unknown;
  return candidates.reduce<(ExistingBatch & { quantity: number }) | null>(
    (nearest, batch) => (nearest === null || batch.expires_at! < nearest.expires_at! ? batch : nearest),
    null,
  );
}

/** 넣을 재료 중 창으로 물을 재료. 순서는 넣을 재료의 순서다 */
export function findExistingMatches(
  incoming: readonly IncomingBatch[],
  existing: readonly ExistingBatch[],
  today: string,
): ExistingMatch[] {
  return incoming.flatMap((item, index) => {
    const batch = findMergeTarget(item, existing, today);
    if (!batch) return [];
    return [
      {
        index,
        batch: { id: batch.id, quantity: batch.quantity, unit: batch.unit, expires_at: batch.expires_at },
        incoming: { quantity: item.quantity, unit: item.unit, expires_at: item.expires_at },
      },
    ];
  });
}

/**
 * 화면이 보낸 선택이 지금 물을 재료와 맞는지. 모두 맞으면 재료 순서 → 더할 묶음 번호(더하지 않으면 없음).
 * 선택이 빠졌거나, 고른 묶음이 지금 찾은 묶음과 다르면(그사이 냉장고가 바뀜) null. 서버가 창을 다시 띄우게 한다
 */
export function resolveChoices(
  matches: readonly ExistingMatch[],
  choices: readonly MergeChoice[] | null,
): Map<number, number> | null {
  const merges = new Map<number, number>();
  for (const match of matches) {
    const choice = choices?.find((c) => c.index === match.index);
    if (!choice) return null;
    if (choice.merge_into === null) continue;
    if (choice.merge_into !== match.batch.id) return null;
    merges.set(match.index, match.batch.id);
  }
  return merges;
}

/** 묶음의 총량 (더한 뒤). 소수 오차를 없앤다 (toStoredAmount와 같은 자리수) */
export function mergedQuantity(match: ExistingMatch): number {
  return Math.round((match.batch.quantity + match.incoming.quantity) * 1000) / 1000;
}
