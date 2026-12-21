import { Suspense } from "react";
import { PrivacyPolicyLink } from "@/components/privacy-policy-link";
import { APP_NAME } from "@/lib/app-info";
import { InstallGuideSheet } from "./install-guide-sheet";
import {
  SocialLoginButtons,
  SocialLoginButtonsFallback,
} from "./social-login-buttons";

// 로그인 화면. 앱 이름과 카카오·구글 로그인 버튼, 그 아래 처리방침 링크(PRIV-3)를 둔다.
// 처리방침을 보고 뒤로 오면 주소의 ?next=가 그대로 남아 있다.
export default function LoginPage() {
  return (
    <div className="flex flex-1 flex-col px-6 pb-8">
      <div className="flex flex-1 items-center justify-center">
        <h1 className="text-3xl font-bold">{APP_NAME}</h1>
      </div>
      {/* 버튼이 주소의 ?next=, ?error=를 읽어서 Suspense로 감싼다 (add/photo 화면과 같은 방식) */}
      <Suspense fallback={<SocialLoginButtonsFallback />}>
        <SocialLoginButtons />
      </Suspense>
      <PrivacyPolicyLink className="mt-2 self-center px-3" />
      <InstallGuideSheet />
    </div>
  );
}
