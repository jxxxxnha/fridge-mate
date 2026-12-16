"use client";

import { useState, useTransition } from "react";
import { unstable_rethrow } from "next/navigation";
import { getPushEndpoint } from "@/lib/push/browser";
import { signOut } from "./actions";

// 로그아웃 버튼 (MY-1). signOut이 로그인 쿠키를 지우고 로그인 화면으로 보낸다.
// 이 기기로 알림이 계속 오지 않게 알림 주소도 같이 넘겨서 지운다 (NOTI-3). 주소는 브라우저만 안다.
export function LogoutButton() {
  const [pending, startLogout] = useTransition();
  const [failed, setFailed] = useState(false);

  function logout() {
    setFailed(false);
    startLogout(async () => {
      try {
        // 성공하면 서버가 로그인 화면으로 보내므로 돌아오는 값이 없다. 실패했을 때만 값이 온다
        const result = await signOut(await getPushEndpoint());
        if (result?.status === "error") setFailed(true);
      } catch (error) {
        // 성공하면 서버의 redirect가 Next.js 내부 신호를 던진다. 실패가 아니니 돌려준다
        unstable_rethrow(error);
        // 인터넷이 끊기면 여기로 온다
        console.error("로그아웃 요청 실패", error);
        setFailed(true);
      }
    });
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={logout}
        disabled={pending}
        className="flex h-12 w-full items-center px-4 text-left active:bg-muted disabled:opacity-50"
      >
        로그아웃
      </button>
      {failed && (
        <p
          role="alert"
          className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-destructive"
        >
          로그아웃 실패
        </p>
      )}
    </div>
  );
}
