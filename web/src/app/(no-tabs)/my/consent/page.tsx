import { Suspense } from "react";
import { redirect } from "next/navigation";
import { io } from "next/cache";
import { FlowScreen } from "@/components/flow-screen";
import { ImageConsentText } from "@/components/image-consent-text";
import { RetryButton } from "@/components/retry-button";
import { formatConsentDay, MY_CONSENT_PATH } from "@/lib/image-consent";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { ConsentForm } from "../../consent/consent-form";

// 사진 보관 동의 (PRIV-2): /my/consent. 마이페이지의 [사진 보관 동의]에서 온다. 모양은 동의 화면(/consent)과 같다.
// 동의한 사람은 동의한 날과 문구를 다시 보고, 아직인 사람은 여기서 동의한다. 동의하면 이 화면에 동의한 날이 나온다.
// 동의를 취소하는 버튼은 없다. 취소하면 사진을 지워야 해서 탈퇴로 대신한다 (#155)
export default function MyConsentPage() {
  return (
    // 동의하기 전에는 아래 고정 바(ConsentForm)가, 동의한 뒤에는 본문이 홈 바 자리를 직접 비운다
    <FlowScreen fallback="/my" className="pb-0">
      <h1 className="px-5 pt-1 pb-3 text-2xl font-extrabold">사진 보관 동의</h1>
      {/* 동의 여부는 요청 때 DB에서 읽으므로 Suspense로 감싼다 (Cache Components) */}
      <Suspense fallback={<p className="px-5 text-ink-sub">불러오는 중</p>}>
        <MyConsent />
      </Suspense>
    </FlowScreen>
  );
}

async function MyConsent() {
  // 로그인 확인(getClaims)이 안에서 지금 시각을 읽어서, 실제 요청이 왔을 때만 아래를 실행한다 (알림 설정과 같은 이유)
  await io();
  const supabase = await createClient();

  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  // 로그인하면 이 화면으로 돌아온다 (proxy가 보통 먼저 보낸다)
  if (!userId) redirect(`/login?${new URLSearchParams({ next: MY_CONSENT_PATH })}`);

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("image_consent_at")
    .eq("id", userId)
    .maybeSingle();

  // profiles 행은 가입할 때 자동으로 만든다 (DB-5). 없으면 저장할 곳도 없으니 읽기 실패와 같게 본다
  if (error || !profile) {
    console.error("마이페이지 사진 보관 동의: 읽기 실패", error?.code ?? "profiles 행 없음");
    return (
      <div className="flex items-center justify-between gap-3 px-5 py-2">
        <p role="alert">불러오지 못함</p>
        <RetryButton />
      </div>
    );
  }

  const consentAt = profile.image_consent_at;
  return (
    <>
      {/* [동의]를 누르면 이 자리에 날짜가 나타난다. 화면 읽기 프로그램이 바뀐 것을 읽게 자리는 늘 둔다 */}
      <div aria-live="polite" className="px-5">
        {consentAt && (
          <p className="-mt-2 pb-3 text-sm text-ink-sub">{formatConsentDay(consentAt)} 동의</p>
        )}
      </div>
      <div className={cn("flex-1 px-5", consentAt ? "pb-[calc(env(safe-area-inset-bottom)+2rem)]" : "pb-8")}>
        <ImageConsentText />
      </div>
      {!consentAt && <ConsentForm next={MY_CONSENT_PATH} here={MY_CONSENT_PATH} />}
    </>
  );
}
