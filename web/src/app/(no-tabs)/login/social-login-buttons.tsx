"use client";

import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { cn } from "cn";
import { stopTurningOn } from "@/lib/push/browser";
import { safeNextPath } from "@/lib/safe-next-path";
import { createClient } from "@/lib/supabase/client";

type Provider = "kakao" | "google";
type LoginError = "cancelled" | "failed";

const ERROR_MESSAGES: Record<LoginError, string> = {
  cancelled: "로그인 취소됨",
  failed: "로그인 실패",
};

// 카카오·구글 로그인 버튼. 누르면 각 회사 로그인 화면으로 넘어간다.
// 주소의 ?next=는 로그인 뒤 돌아갈 화면 (로그인 안 한 사용자를 보낼 때 proxy.ts가 붙인다), ?error=는 콜백에서 실패했을 때 붙는다.
// 주소를 읽으므로 page.tsx에서 Suspense로 감싼다.
export function SocialLoginButtons() {
  const searchParams = useSearchParams();
  const next = safeNextPath(searchParams.get("next"));
  const errorParam = searchParams.get("error");

  const [pending, setPending] = useState<Provider | null>(null);
  const [error, setError] = useState<LoginError | null>(
    errorParam === "cancelled" || errorParam === "failed" ? errorParam : null,
  );

  // 카카오·구글 화면에서 휴대폰 뒤로가기로 돌아오면 브라우저가 이 화면을 누른 상태 그대로 꺼내 온다.
  // 그대로 두면 버튼이 계속 잠겨 있으니 풀어 준다.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setPending(null);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  async function signIn(provider: Provider) {
    setPending(provider);
    setError(null);
    // 다른 계정으로 로그인할 수 있다
    stopTurningOn();

    // 지금 접속한 주소로 돌아오게 한다. 그래야 PR 미리보기 주소에서도 그 주소로 돌아온다.
    // 이 주소가 Supabase의 Redirect URLs에 없으면 Supabase는 Site URL로 보낸다.
    const redirectTo = new URL("/auth/callback", window.location.origin);
    redirectTo.searchParams.set("next", next);

    const { error } = await createClient().auth.signInWithOAuth({
      provider,
      options: { redirectTo: redirectTo.toString() },
    });

    // 성공하면 브라우저가 카카오·구글 화면으로 넘어가서 여기까지 오지 않는다.
    if (error) {
      setPending(null);
      setError("failed");
    }
  }

  return (
    <LoginButtonsView
      error={error ? ERROR_MESSAGES[error] : null}
      pending={pending}
      disabled={pending !== null}
      onSelect={signIn}
    />
  );
}

// 주소를 읽기 전에 잠깐 보이는 버튼. 모양은 같고 누를 수 없다.
export function SocialLoginButtonsFallback() {
  return <LoginButtonsView error={null} pending={null} disabled />;
}

function LoginButtonsView({
  error,
  pending,
  disabled,
  onSelect,
}: {
  error: string | null;
  pending: Provider | null;
  disabled: boolean;
  onSelect?: (provider: Provider) => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      {error && (
        <p role="alert" className="text-center text-sm text-warn">
          {error}
        </p>
      )}

      <button
        type="button"
        onClick={() => onSelect?.("kakao")}
        disabled={disabled}
        aria-busy={pending === "kakao"}
        className={cn(
          buttonBase,
          "bg-kakao text-kakao-foreground active:brightness-95",
        )}
      >
        {pending === "kakao" ? <Spinner /> : <KakaoSymbol />}
        카카오 로그인
      </button>

      <button
        type="button"
        onClick={() => onSelect?.("google")}
        disabled={disabled}
        aria-busy={pending === "google"}
        className={cn(
          buttonBase,
          "border border-google-border bg-google text-google-foreground active:brightness-95",
        )}
      >
        {pending === "google" ? <Spinner /> : <GoogleLogo />}
        Google 계정으로 로그인
      </button>
    </div>
  );
}

// 높이 56px. 아이콘을 글자 옆에 두고 함께 가운데로 맞춘다 (시안 11, 두 회사 버튼 규칙이 모두 허용하는 자리)
const buttonBase =
  "flex h-14 w-full items-center justify-center gap-2 rounded-sm px-4 text-base font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60 [&>svg]:size-5 [&>svg]:shrink-0";

function Spinner() {
  return <LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none" />;
}

// 카카오 말풍선 심볼. 카카오 규칙대로 검은색(버튼 글자색)으로 그린다.
function KakaoSymbol() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 3C6.48 3 2 6.54 2 10.9c0 2.82 1.87 5.29 4.69 6.69l-.95 3.48c-.08.3.26.55.53.37l4.16-2.75c.51.06 1.04.1 1.57.1 5.52 0 10-3.54 10-7.89S17.52 3 12 3z" />
    </svg>
  );
}

// 구글 "G" 로고. 네 가지 색을 바꾸지 않는 것이 구글 규칙이다.
function GoogleLogo() {
  return (
    <svg aria-hidden viewBox="0 0 48 48">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}
