import Image from "next/image";
import { getIngredientPhoto } from "@/components/ingredient/ingredient-photos";
import { loadRecipeData } from "@/lib/recipe-recommendation-data";
import type { ShoppingItem, ShoppingStock } from "@/lib/shopping-recommendation";

export async function ShoppingSuggestions({ inventory, today }: {
  inventory: readonly ShoppingStock[];
  today: string;
}) {
  let items: ShoppingItem[];
  try {
    // 목록과 같은 재고를 쓴다. 모델에 넣을 재료가 없으면 레시피와 사전을 읽지 않는다.
    const { hasShoppingInput, recommendShopping } = await import("@/lib/shopping-recommendation");
    if (!hasShoppingInput(inventory, today)) return null;
    const { input, ingredients } = await loadRecipeData({ forSearch: false, inventory });
    items = recommendShopping(input, ingredients, today);
  } catch {
    console.error("장보기 추천 불러오기 실패");
    return null;
  }
  if (!items.length) return null;

  return (
    <section aria-labelledby="shopping-heading" className="px-4 pt-4 pb-6">
      <h2 id="shopping-heading" className="mb-2 pl-1 text-lg font-bold">장보기 추천</h2>
      <ul className="divide-y divide-line">
        {items.map(({ ingredient_id, name, added_recipes }) => {
          const photo = getIngredientPhoto(name);
          return (
            <li key={ingredient_id} className="flex min-h-15 items-center gap-3 py-2">
              <div className="size-11 shrink-0">
                {photo && (
                  <Image src={photo} alt="" width={44} height={44} unoptimized
                    className="size-11 object-contain drop-shadow-photo" />
                )}
              </div>
              <div className="min-w-0">
                <p className="font-semibold break-words">{name}</p>
                <p className="text-ink-sub tabular-nums">
                  {added_recipes > 0 ? `추천 요리 ${added_recipes}개 늘어남` : "지금 재료와 잘 어울림"}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
