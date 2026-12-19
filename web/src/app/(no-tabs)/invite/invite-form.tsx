"use client";

import { useId, useState, useTransition } from "react";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { signOut } from "@/app/(tabs)/my/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { redeemInviteCode, type InviteResult } from "./actions";

// 초대 코드 칸과 [확인]. 주 버튼은 [확인] 하나다 (DESIGN.md 5장).
// 실수로 만든 계정이면 나갈 수 있게 [로그아웃]과 [탈퇴]를 아래에 둔다.
// broken: profiles 행이 없어 코드를 넣을 수 없는 계정. 칸 대신 나갈 길만 보여 준다
export function InviteForm({ next, broken }: { next: string; broken: boolean }) {
  const id = useId();
  const [code, setCode] = useState("");
  const [result, setResult] = useState<InviteResult | null>(null);
  const [checking, startChecking] = useTransition();
  const [leaving, startLeaving] = useTransition();
  const busy = checking || leaving;

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || code.trim() === "") return;
    setResult(null);
    startChecking(async () => {
      try {
        // 통과하면 서버가 온보딩이나 next로 보내므로 돌아오는 값이 없다. 실패했을 때만 이유가 온다
        const failed = await redeemInviteCode(code, next);
        if (failed?.status === "error") setResult(failed);
      } catch (error) {
        // 통과하면 서버의 redirect가 Next.js 내부 신호(NEXT_REDIRECT)를 던진다. 실패가 아니니 돌려준다
        unstable_rethrow(error);
        console.error("초대 코드: 확인 요청 실패", error);
        setResult({ status: "error", message: "확인 실패" });
      }
    });
  }

  function logout() {
    if (busy) return;
    setResult(null);
    startLeaving(async () => {
      try {
        // 코드를 넣기 전에는 알림을 켤 수 없어서 지울 알림 주소가 없다
        const failed = await signOut(null);
        if (failed?.status === "error") setResult({ status: "error", message: "로그아웃 실패" });
      } catch (error) {
        unstable_rethrow(error);
        console.error("초대 코드: 로그아웃 요청 실패", error);
        setResult({ status: "error", message: "로그아웃 실패" });
      }
    });
  }

  const errorId = `${id}-error`;
  const error = result && (
    <div id={errorId} className="flex items-center justify-between gap-3">
      <p role="alert" className="text-destructive">
        {result.message}
      </p>
      {result.needsLogin && (
        <Link
          // 다시 로그인하면 콜백이 이 화면으로 보내고, 코드를 넣으면 가려던 화면(next)으로 간다
          href={`/login?${new URLSearchParams({ next })}`}
          className="flex h-11 shrink-0 items-center rounded-lg border border-border px-4 text-base active:bg-muted"
        >
          로그인
        </Link>
      )}
    </div>
  );

  const leave = (
    <div className="flex gap-2">
      <Button type="button" variant="ghost" onClick={logout} disabled={busy} className="h-12 flex-1 text-base">
        {leaving ? "로그아웃 중" : "로그아웃"}
      </Button>
      <Link
        href="/my/withdraw"
        aria-disabled={busy || undefined}
        // 기다리는 동안 키보드(Enter)로도 넘어가지 않게 한다. pointer-events-none은 누르기만 막는다
        tabIndex={busy ? -1 : undefined}
        onClick={(e) => {
          if (busy) e.preventDefault();
        }}
        className="flex h-12 flex-1 items-center justify-center rounded-lg text-base active:bg-muted aria-disabled:pointer-events-none aria-disabled:opacity-50"
      >
        탈퇴
      </Link>
    </div>
  );

  if (broken) {
    return (
      <div className="flex flex-1 flex-col gap-3 px-4 pt-2">
        <p role="alert">계정 정보를 불러오지 못함</p>
        {error}
        {leave}
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-1 flex-col">
      <div className="flex flex-1 flex-col gap-2 px-4 pt-2">
        <label htmlFor={`${id}-code`} className="text-base font-medium">
          코드
        </label>
        <Input
          id={`${id}-code`}
          name="code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          maxLength={32}
          aria-invalid={result && !result.needsLogin ? true : undefined}
          aria-describedby={result ? errorId : undefined}
          className="h-11 text-base uppercase tracking-widest"
        />
        {error}
      </div>
      {/* 하단 고정. 홈 바에 가리지 않게 여백은 화면 틀(no-tabs layout)이 둔다 */}
      <div className="sticky bottom-0 flex flex-col gap-2 border-t border-border bg-background px-4 py-3">
        <Button type="submit" disabled={busy || code.trim() === ""} className="h-12 text-base">
          {checking ? "확인 중" : "확인"}
        </Button>
        {leave}
      </div>
    </form>
  );
}
