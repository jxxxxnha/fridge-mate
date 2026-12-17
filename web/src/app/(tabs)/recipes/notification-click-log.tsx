"use client";

import { useEffect, useRef } from "react";

export function NotificationClickLog() {
  const sent = useRef(false);

  useEffect(() => {
    if (sent.current) return;
    // 같은 방문에서 재마운트하거나 새로고침해도 다시 기록하지 않는다.
    // 새 알림으로 다시 들어오면 새 방문 기록 항목이 생기므로 다시 기록한다.
    const state = window.history.state as Record<string, unknown> | null;
    if (state?.notificationClicked === true) return;
    sent.current = true;
    void fetch("/api/event-logs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event_name: "notification_clicked", properties: {} }),
    }).then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      window.history.replaceState({ ...window.history.state, notificationClicked: true }, "");
    }).catch((error) => {
      sent.current = false;
      console.error("알림 클릭 기록 실패", error);
    });
  }, []);

  return null;
}
