// 앱을 연 기록(app_opened)을 남긴다 (LOG-3, 설계 문서 6-6). 재사용률을 이 기록으로 센다.
// - 3초 이상 보고 있을 때만 남긴다. 실수로 열었다가 바로 닫은 것을 빼기 위해서다
// - 앱을 켜 둔 채 날짜(한국 시간)가 바뀐 뒤 돌아오면 한 번 더 남긴다
// - 같은 날 다른 앱에 갔다가 돌아온 것은 다시 남기지 않는다

import { getTodayKST } from "@/lib/expiry"
import { sendEvent } from "@/lib/send-event"

export const MIN_VISIBLE_MS = 3000

let tracking = false
/** 마지막으로 남긴 날(한국 날짜). 앱을 새로 열면 비어 있다 */
let recordedDate: string | null = null
let timer: ReturnType<typeof setTimeout> | undefined

function schedule() {
  clearTimeout(timer)
  if (document.visibilityState !== "visible" || recordedDate === getTodayKST()) return
  timer = setTimeout(async () => {
    const today = getTodayKST()
    recordedDate = today
    const sent = await sendEvent({ event_name: "app_opened", properties: {} })
    // 인터넷이 끊겨 보내지 못했으면 다음에 돌아왔을 때 다시 남긴다
    if (!sent && recordedDate === today) recordedDate = null
  }, MIN_VISIBLE_MS)
}

/**
 * 로그인한 화면이 처음 뜰 때 부른다 (app-opened-log.tsx). 여러 번 불러도 한 번만 시작한다.
 * 화면이 아니라 앱 전체에서 시간을 잰다. 열자마자 다른 화면으로 넘어가도 3초가 이어진다.
 */
export function trackAppOpened() {
  if (tracking) return
  tracking = true
  document.addEventListener("visibilitychange", schedule)
  schedule()
}
