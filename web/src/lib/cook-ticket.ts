// 냉털 티켓 (시안 09-1)에 쓰는 값을 만든다. DB를 부르지 않는 순수 함수만 둔다.
// 원본은 DB 함수 cooking_ticket이 돌려준 값이다 (supabase/migrations/20261225130000_cooking_ticket.sql).

import { getExpiryStatus, getTodayKST } from "@/lib/expiry";

export type CookTicket = {
  title: string;
  imageUrl: string | null;
  /** "12.16 수" (한국 시간) */
  date: string;
  /** 요리 완료를 저장한 시각 "19:40" (한국 시간) */
  time: string;
  servings: number | null;
  /** 이번 달 몇 번째 요리인지 */
  monthCount: number;
  /** 이 요리로 다 쓴 재고 줄 수. 0이면 "냉털 성공"을 보여 주지 않는다 */
  usedUp: number;
  /** 바코드 아래 번호 "20261216-0015" (날짜-이번 달 몇 번째) */
  number: string;
  /** expiring: 요리한 날 임박(0~3일 남음)이었는지 */
  ingredients: { id: number; name: string; expiring: boolean }[];
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** DB 값을 티켓으로 바꾼다. 기록이 없거나 꼭 필요한 값(시각, 이름, 몇 번째)이 없으면 null */
export function toCookTicket(data: unknown): CookTicket | null {
  if (!isObject(data)) return null;
  const { completed_at, title, image_url, servings, month_count, used_up, ingredients } = data;
  if (typeof completed_at !== "string" || typeof title !== "string" || title === "") return null;
  if (!isCount(month_count) || month_count < 1 || !isCount(used_up)) return null;
  const at = new Date(completed_at);
  if (Number.isNaN(at.getTime())) return null;

  const day = getTodayKST(at);
  const [, month, dayOfMonth] = day.split("-").map(Number);
  const weekday = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", weekday: "short" }).format(at);

  return {
    title,
    imageUrl: typeof image_url === "string" && image_url !== "" ? image_url : null,
    date: `${month}.${dayOfMonth} ${weekday}`,
    time: new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Seoul",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(at),
    servings: isCount(servings) && servings > 0 ? servings : null,
    monthCount: month_count,
    usedUp: used_up,
    number: `${day.replaceAll("-", "")}-${String(month_count).padStart(4, "0")}`,
    ingredients: (Array.isArray(ingredients) ? ingredients : []).flatMap((item) =>
      isObject(item) && isCount(item.ingredient_id) && typeof item.name === "string"
        ? [{
            id: item.ingredient_id,
            name: item.name,
            expiring: typeof item.expires_at === "string" && getExpiryStatus(item.expires_at, day) === "expiring",
          }]
        : [],
    ),
  };
}
