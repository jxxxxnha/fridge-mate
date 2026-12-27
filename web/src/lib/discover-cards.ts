/**
 * 이미 본 카드에서 지금은 보여 주지 않는 레시피를 뺀다. 카드를 보다가 못 먹는 재료를 새로 고른 경우다.
 * index는 보던 카드의 순서다. 앞에서 빠진 만큼 당기고, 보던 카드가 빠졌으면 그 뒤 카드의 자리가 된다
 * (뒤에 남은 카드가 없으면 카드 수와 같아서, 이어 받은 첫 카드가 보인다).
 */
export function withoutHidden<Card extends { recipe_id: number }>(
  cards: readonly Card[],
  index: number,
  hiddenIds: readonly number[],
  alternativeIngredients?: Record<number, string[]>,
): { cards: Card[]; index: number } {
  const hidden = new Set(hiddenIds);
  const isShown = (card: Card) => !hidden.has(card.recipe_id);
  const visible = cards.filter(isShown).map((card) => {
    const ingredients = alternativeIngredients?.[card.recipe_id];
    return ingredients ? { ...card, ingredients } : card;
  });
  return { cards: visible, index: cards.slice(0, index).filter(isShown).length };
}
