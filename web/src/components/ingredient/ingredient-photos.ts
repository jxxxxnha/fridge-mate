// 재료 카드에 보여 주는 재료 사진 (DESIGN-1). 사전의 표준 이름(ingredients.name)마다 파일 하나다.
// 사진은 web/public/ingredients/에 있다. 배경이 투명한 132×132 webp이고, 화면에는 44px로 나온다.
// 사진을 추가할 때는 파일을 그 폴더에 넣고 여기에 한 줄 적는다. 없는 재료는 카드의 사진 자리가 빈다.
//
// 재료 번호(ingredient_id)로 잇지 않는 이유: 번호는 DB가 만들어서 개발용과 베타용이 다를 수 있다.
// 재료를 비교하거나 저장하는 데는 쓰지 않고 그림을 고르는 데만 쓴다.
const PHOTOS: Readonly<Record<string, string>> = {
  감자: "potato",
  고추: "red-pepper",
  김치: "kimchi",
  느타리버섯: "oyster-mushroom",
  다시마: "kelp",
  달걀: "egg",
  당근: "carrot",
  대파: "green-onion",
  돼지고기: "pork",
  두부: "tofu",
  마늘: "garlic",
  멸치: "anchovy",
  무: "radish",
  바지락: "clam",
  부추: "chives",
  브로콜리: "broccoli",
  생강: "ginger",
  소고기: "beef",
  시금치: "spinach",
  애호박: "zucchini",
  양파: "onion",
  우유: "milk",
  청양고추: "cheongyang-pepper",
  토마토: "tomato",
  팽이버섯: "enoki",
};

/** 재료 사진 주소. 사진이 없는 재료면 null */
export function getIngredientPhoto(name: string): string | null {
  return Object.hasOwn(PHOTOS, name) ? `/ingredients/${PHOTOS[name]}.webp` : null;
}
