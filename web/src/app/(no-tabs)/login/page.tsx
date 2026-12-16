import { Suspense } from "react";
import { APP_NAME } from "@/lib/app-info";
import { InstallGuideSheet } from "./install-guide-sheet";
import {
  SocialLoginButtons,
  SocialLoginButtonsFallback,
} from "./social-login-buttons";

// 로그인 화면. 앱 이름과 카카오·구글 로그인 버튼만 둔다.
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
      <InstallGuideSheet />
    </div>
  );
}
