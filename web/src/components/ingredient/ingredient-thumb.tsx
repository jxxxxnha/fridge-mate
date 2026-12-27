import Image from "next/image";
import { getIngredientPhoto } from "./ingredient-photos";

// 레시피 상세(시안 09)와 사용량 확인 창(시안 09-2)의 재료 사진 38px.
// 사전에 없는 재료(name이 null)는 점선 원에 물음표, 사진이 없는 재료는 자리만 비운다 (인식 결과 확인과 같다).
// 이름이 옆에 있어서 화면 읽기 프로그램에는 알리지 않는다.
export function IngredientThumb({ name }: { name: string | null }) {
  if (name === null) {
    return (
      <span
        aria-hidden
        className="flex size-9.5 shrink-0 items-center justify-center rounded-full border-[1.5px] border-dashed border-line-strong text-sm text-ink-sub"
      >
        ?
      </span>
    );
  }
  const photo = getIngredientPhoto(name);
  return (
    <span className="size-9.5 shrink-0">
      {photo && (
        <Image
          src={photo}
          alt=""
          width={38}
          height={38}
          // 이미 작게 줄여 둔 파일이라 서버에서 다시 줄이지 않는다
          unoptimized
          className="size-9.5 object-contain drop-shadow-photo"
        />
      )}
    </span>
  );
}
