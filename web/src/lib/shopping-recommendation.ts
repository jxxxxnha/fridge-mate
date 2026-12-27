import "server-only";

import { getExpiryStatus, getTodayKST } from "@/lib/expiry";
import { groupRecipes, type RecommendationInput } from "@/lib/recipe-recommendation";
import model from "@/lib/shopping-model.json";

type Ingredient = { id: number; name: string; owner_id: string | null; category: string };
export type ShoppingItem = { ingredient_id: number; name: string; added_recipes: number };
export type ShoppingStock = RecommendationInput["inventory"][number] & {
  ingredients: Omit<Ingredient, "id"> & { is_basic_seasoning: boolean; is_always_available: boolean };
};

const modelNames = new Set(model.names);

/** 목록에서 이미 읽은 정보만으로 모델에 들어갈 재료가 있는지 확인한다. */
export function hasShoppingInput(inventory: readonly ShoppingStock[], today: string) {
  return inventory.some(({ ingredients: item, expires_at }) =>
    item.owner_id === null && item.category !== "sauce" && !item.is_basic_seasoning && !item.is_always_available
    && modelNames.has(item.name) && getExpiryStatus(expires_at, today) !== "expired");
}

// scripts/shopping_model.py가 행 우선으로 저장한 float32. 서버 모듈을 읽을 때 한 번만 푼다.
function decode(encoded: string) {
  const bytes = Buffer.from(encoded, "base64");
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
}

const ease = decode(model.ease);
const nets = model.nets.map((layers) => layers.map(({ weights, bias }) => ({
  weights: decode(weights), bias,
})));

function score(indices: number[]) {
  const input = new Float64Array(model.names.length);
  for (const index of indices) input[index] = 1 / Math.sqrt(indices.length);
  const probabilities = new Float64Array(input.length);

  for (const layers of nets) {
    let values = input;
    for (const [i, { weights, bias }] of layers.entries()) {
      const next = new Float64Array(bias.length);
      for (let row = 0; row < bias.length; row++) {
        let sum = bias[row];
        const offset = row * values.length;
        for (let col = 0; col < values.length; col++) sum += weights[offset + col] * values[col];
        // 인코더와 디코더에만 tanh를 쓴다. 추론 시에는 잠재 벡터의 평균을 그대로 넘긴다.
        next[row] = i === 0 || i === 2 ? Math.tanh(sum) : sum;
      }
      values = next;
    }
    const max = Math.max(...values);
    const exp = values.map((value) => Math.exp(value - max));
    const total = exp.reduce((a, b) => a + b, 0);
    for (let i = 0; i < exp.length; i++) probabilities[i] += exp[i] / total / nets.length;
  }

  // 빈도 보정값과 EASE의 출력별 가중치는 학습 때 계산해 둔다.
  return probabilities.map((p, i) => {
    let result = Math.log(p + 1e-12) - model.penalty[i];
    for (const index of indices) result += ease[index * input.length + i];
    return result;
  });
}

const recommendedIds = (input: RecommendationInput, today: string) =>
  groupRecipes(input, today).recommended.map(({ recipe_id }) => recipe_id);

/** 이 재료 하나를 사면 레시피 탭의 추천에 새로 들어오는 레시피 번호. 추천 순서대로다 */
export function addedRecipeIds(
  input: RecommendationInput,
  ingredientId: number,
  today = getTodayKST(),
  before: ReadonlySet<number> = new Set(recommendedIds(input, today)),
): number[] {
  // 수량과 단위는 추천 기준에 영향을 주지 않는다. 구매는 항상 원래 재고에서 한 품목씩 가정한다.
  const inventory = [...input.inventory, { ingredient_id: ingredientId, quantity: 1, unit: "개", expires_at: null }];
  return recommendedIds({ ...input, inventory }, today).filter((id) => !before.has(id));
}

/** listedIds는 이미 장보기 목록에 담은 재료다. 빼고 나서 5개를 고른다 */
export function recommendShopping(
  input: RecommendationInput,
  ingredients: readonly Ingredient[],
  today = getTodayKST(),
  listedIds: readonly number[] = [],
): ShoppingItem[] {
  const seasonings = new Set([
    input.water_ingredient_id, ...input.basic_seasoning_ids, ...(input.recipe_seasoning_ids ?? []),
  ]);
  const official = new Map(ingredients
    .filter((item) => item.owner_id === null && item.category !== "sauce" && !seasonings.has(item.id))
    .map(({ name, id }) => [name, id]));
  const ids = model.names.map((name) => official.get(name));
  const blocked = new Set([...input.excluded_ids, ...listedIds]);
  const available = new Set<number>();
  for (const item of input.inventory) {
    // 기한이 지난 재료도 재구매 후보에서는 뺀다.
    blocked.add(item.ingredient_id);
    if (getExpiryStatus(item.expires_at, today) !== "expired") available.add(item.ingredient_id);
  }
  const indices = ids.flatMap((id, i) => id !== undefined && available.has(id) ? [i] : []);
  if (!indices.length) return [];

  const scores = score(indices);
  const candidates = ids.flatMap((id, i) =>
    id !== undefined && !blocked.has(id) ? [{ id, index: i, score: scores[i] }] : []);
  // Python의 top_five와 동일하게 동점은 모델에 저장된 순서를 따른다.
  const top = candidates.sort((a, b) => b.score - a.score || a.index - b.index).slice(0, 5);
  const before = new Set(recommendedIds(input, today));
  return top.map(({ id }) => ({
    ingredient_id: id, name: input.ingredient_names[id], added_recipes: addedRecipeIds(input, id, today, before).length,
  }));
}
