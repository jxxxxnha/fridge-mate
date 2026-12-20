const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** UUID 모양의 값인지. 화면 코드와 서버 코드에서 같이 쓴다 */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value)
}
