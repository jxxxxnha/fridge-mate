// 사진 등록 종류: 영수증(receipt), 식재료 사진(photo), 쇼핑앱 주문내역 캡처(order_capture, #250).
// DB recognitions.source_type, AI 서버 schemas.py의 source_type과 같은 값이다 (설계 문서 6장).
// AI 서버 주소(/recognize/{종류})에도 그대로 붙는다.
// DB 타입(database.types.ts)에서는 string이라, 주소 같은 바깥 값은 isSourceType으로 확인하고 쓴다.
export const SOURCE_TYPES = ["receipt", "photo", "order_capture"] as const;

export type SourceType = (typeof SOURCE_TYPES)[number];

export const SOURCE_TYPE_LABELS: Record<SourceType, string> = {
  receipt: "영수증",
  photo: "식재료 사진",
  order_capture: "주문내역 캡처",
};

/** 종류를 아직 모르거나 모르는 값일 때 쓰는 사진 화면 제목 */
export const UNKNOWN_SOURCE_LABEL = "사진 등록";

export function isSourceType(value: unknown): value is SourceType {
  return (
    typeof value === "string" &&
    (SOURCE_TYPES as readonly string[]).includes(value)
  );
}
