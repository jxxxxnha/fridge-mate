// 화면에서 행동 기록(POST /api/event-logs, LOG-2)을 보낸다 (LOG-3).
// 기다리지 않고 부른다. 기록에 실패해도 화면의 원래 동작은 그대로 이어진다.

import type { EventLog } from "@/lib/event-log"

/** 서버에 닿았으면 true. 실패해도 예외를 던지지 않는다 */
export async function sendEvent(event: EventLog): Promise<boolean> {
  try {
    const response = await fetch("/api/event-logs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(event),
      // 누르자마자 앱을 닫거나 다른 화면으로 가도 요청이 끊기지 않게 한다
      keepalive: true,
    })
    return response.ok
  } catch (error) {
    console.error("행동 기록: 서버에 닿지 못함", error instanceof Error ? error.name : error)
    return false
  }
}
