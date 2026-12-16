"use client";

import { useFormStatus } from "react-dom";
import { signOut } from "./actions";

// 로그아웃 버튼 (MY-1). signOut이 로그인 쿠키를 지우고 로그인 화면으로 보낸다.
// 로그아웃할 때 이 기기의 알림 구독을 지우는 일은 NOTI-3에서 이 버튼에 붙인다.
// 기기 주소(endpoint)는 브라우저만 알고, 구독 지우기(DELETE /api/push-subscriptions)는 로그인한 사람만 부를 수 있다.
// 그래서 서버 함수(signOut)가 아니라 이 화면 컴포넌트에서 로그아웃하기 전에 지워야 한다.
export function LogoutButton() {
  return (
    <form action={signOut}>
      <SubmitRow />
    </form>
  );
}

// 서버를 기다리는 동안 다시 누르지 못하게 막는다 (DESIGN.md 5장 2번).
// useFormStatus는 <form> 안쪽 컴포넌트에서만 상태를 읽어서 따로 뺀다
function SubmitRow() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="flex h-12 w-full items-center px-4 text-left active:bg-muted disabled:opacity-50"
    >
      로그아웃
    </button>
  );
}
