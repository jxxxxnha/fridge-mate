"use client";

import { useEffect } from "react";

let requestPending = false;
// 기록에 실패한 알림 번호. 실패하기 전에 다른 화면으로 옮겼으면 그 방문의 표시를 지울 수 없어서 따로 적어 둔다
const failed = new Set<string | null>();

/** notificationId: 알림 주소의 nid. 번호를 붙이기 전에 보낸 알림이면 null */
export function NotificationClickLog({ notificationId }: { notificationId: string | null }) {
  useEffect(() => {
    if (requestPending) return;
    // 같은 방문에서 재마운트하거나 새로고침해도 다시 기록하지 않는다.
    // 새 알림으로 다시 들어오면 새 방문 기록 항목이 생기므로 다시 기록한다.
    const state = window.history.state as Record<string, unknown> | null;
    if (state?.notificationClicked === true && !failed.has(notificationId)) return;
    failed.delete(notificationId);
    requestPending = true;
    // 응답을 기다리는 동안 필터나 레시피를 눌러 옮겨 가면 다른 방문 기록 항목에 표시하게 되므로 보내기 전에 표시한다
    window.history.replaceState({ ...state, notificationClicked: true }, "");
    void fetch("/api/event-logs", {
      method: "POST",
      // 응답 전에 새로고침해도 요청이 끊기지 않게 한다
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event_name: "notification_clicked", properties: { notification_id: notificationId } }),
    }).then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    }).catch((error) => {
      // 실패하면 같은 방문이나 돌아온 뒤에 다시 시도할 수 있게 한다
      failed.add(notificationId);
      window.history.replaceState({ ...window.history.state, notificationClicked: undefined }, "");
      console.error("알림 클릭 기록 실패", error);
    }).finally(() => {
      requestPending = false;
    });
  }, [notificationId]);

  return null;
}
