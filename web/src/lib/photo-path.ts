// 사진 보관함(recognition-images)의 이름과 경로 규칙. 화면(ADD-3 올리기)과 서버(ADD-4 분석 요청)가 같이 쓴다.
// 경로 규칙: {user_id}/{YYYY-MM-DD}/{임의 이름}.jpg (DB-3)

import { getTodayKST } from "@/lib/expiry"

export const RECOGNITION_BUCKET = "recognition-images"

// 날짜는 한국 시간 기준이다. 보관함은 같은 이름으로 덮어쓸 수 없어서 매번 새 이름을 만든다.
export function buildPhotoPath(userId: string, now: Date = new Date()): string {
  return `${userId}/${getTodayKST(now)}/${crypto.randomUUID()}.jpg`
}

const PHOTO_FILE_PATTERN = /^\d{4}-\d{2}-\d{2}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$/

/**
 * buildPhotoPath로 만든 본인 사진 경로인지.
 * 맨 앞 폴더가 본인 id여야 하고, 나머지도 규칙 모양 그대로여야 한다 ("..", 다른 폴더 깊이 등을 막는다).
 */
export function isOwnPhotoPath(path: string, userId: string): boolean {
  const prefix = `${userId}/`
  return path.startsWith(prefix) && PHOTO_FILE_PATTERN.test(path.slice(prefix.length))
}
