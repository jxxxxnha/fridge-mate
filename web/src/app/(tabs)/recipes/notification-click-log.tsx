"use client";

import { useEffect } from "react";

let requestPending = false;

/** notificationId: 알림 주소의 nid. 번호를 붙이기 전에 보낸 알림이면 null */
export function NotificationClickLog({ notificationId }: { notificationId: string | null }) {
  useEffect(() => {
    if (requestPending) return;
    // 같은 방문에서 재마운트하거나 새로고침해도 다시 기록하지 않는다.
    // 새 알림으로 다시 들어오면 새 방문 기록 항목이 생기므로 다시 기록한다.
    const state = window.history.state as Record<string, unknown> | null;
    if (state?.notificationClicked === true) return;
    requestPending = true;
    // 응답을 기다리는 동안 필터나 레시피를 눌러 옮겨 가면 다른 방문 기록 항목에 표시하게 되므로 보내기 전에 표시한다
    window.history.replaceState({ ...state, notificationClicked: true }, "");
    void fetch("/api/event-logs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event_name: "notification_clicked", properties: { notification_id: notificationId } }),
    }).then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    }).catch((error) => {
      // 실패하면 표시를 지워 같은 방문에서 다시 시도할 수 있게 한다
      window.history.replaceState({ ...window.history.state, notificationClicked: undefined }, "");
      console.error("알림 클릭 기록 실패", error);
    }).finally(() => {
      requestPending = false;
    });
  }, [notificationId]);

  return null;
}
