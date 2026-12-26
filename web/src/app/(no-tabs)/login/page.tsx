import { Suspense } from "react";
import { preload } from "react-dom";
import { PrivacyPolicyLink } from "@/components/privacy-policy-link";
import { APP_NAME } from "@/lib/app-info";
import { LoginStage } from "./login-stage";
import {
  SocialLoginButtons,
  SocialLoginButtonsFallback,
} from "./social-login-buttons";

/** 앱 이름 글꼴. globals.css의 "Ok DanDan"과 같은 주소다 */
const LOGO_FONT = "https://cdn.jsdelivr.net/gh/projectnoonnu/2508-2@1.0/OkDanDan-Bold.woff2";

// 로그인 화면 (시안 11). 위는 재료가 된장찌개가 되는 접시 장면, 아래 흰 판은 앱 이름과 카카오·구글 로그인 버튼, 처리방침 링크(PRIV-3)다.
// 판은 시안처럼 368px이고, 짧은 화면에서는 줄여서 접시 자리를 남긴다. 접시 장면은 남은 자리에 맞춰 크기가 바뀐다.
// 처리방침을 보고 뒤로 오면 주소의 ?next=가 그대로 남아 있다.
export default function LoginPage() {
  // 글꼴이 늦게 오면 이름이 다른 글꼴로 보였다가 바뀐다. 화면과 함께 받기 시작해서 그 시간을 줄인다
  preload(LOGO_FONT, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });

  return (
    // 바깥 틀((no-tabs)/layout.tsx)이 비워 둔 홈 바 자리까지 판의 흰 바탕을 잇는다
    <div className="-mb-[env(safe-area-inset-bottom)] flex flex-1 flex-col overflow-hidden bg-screen">
      <LoginStage />
      <div className="relative z-10 flex min-h-[min(368px,44dvh)] flex-col rounded-t-sm border-t border-line bg-background px-6 pt-8 pb-[calc(env(safe-area-inset-bottom)+0.5rem)]">
        <h1 className="font-logo text-[34px] leading-[1.1] font-bold tracking-[-0.01em] text-ink">
          {APP_NAME}
        </h1>
        {/* 좁은 화면에서는 문장 사이에서 줄을 넘긴다 */}
        <p className="mt-3 text-lg text-ink">
          <span className="inline-block">오늘 뭐 먹지?</span>{" "}
          <span className="inline-block">냉장고에게 맡기세요.</span>
        </p>
        <div className="mt-auto pt-6">
          {/* 버튼이 주소의 ?next=, ?error=를 읽어서 Suspense로 감싼다 (add/photo 화면과 같은 방식) */}
          <Suspense fallback={<SocialLoginButtonsFallback />}>
            <SocialLoginButtons />
          </Suspense>
        </div>
        <PrivacyPolicyLink className="mt-2 self-center px-3 text-ink-sub" />
      </div>
    </div>
  );
}
