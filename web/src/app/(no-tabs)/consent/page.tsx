import { Suspense } from "react";
import { redirect } from "next/navigation";
import { FlowScreen } from "@/components/flow-screen";
import { ImageConsentText } from "@/components/image-consent-text";
import { RetryButton } from "@/components/retry-button";
import { CONSENT_LATER_PATH, consentPath } from "@/lib/image-consent";
import { safeNextPath } from "@/lib/safe-next-path";
import { createClient } from "@/lib/supabase/server";
import { ConsentForm } from "./consent-form";

// 사진 보관 동의 화면 (PRIV-2). 온보딩 첫 단계(시안 12)와 같은 모양이고, 단계 숫자 자리에 뒤로 가기가 있다.
// 사진을 쓰려는데 동의하지 않았으면 사진 화면(/add/photo)이 여기로 보낸다. ?next=는 가려던 사진 화면이다.
// [동의]하면 next로, [나중에]를 누르면 등록 방식 화면으로 간다. 온보딩을 마친 Layer 1 계정도 여기서 처음 본다.
export default function ConsentPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  return (
    // 아래 고정 바(ConsentForm)가 홈 바 자리를 직접 비운다
    <FlowScreen fallback={CONSENT_LATER_PATH} className="pb-0">
      <h1 className="px-5 pt-1 pb-3 text-2xl font-extrabold">사진 보관 동의</h1>
      {/* 동의 여부와 주소의 ?next=는 요청 때 읽으므로 Suspense로 감싼다 (Cache Components) */}
      <Suspense fallback={<p className="px-5 text-ink-sub">불러오는 중</p>}>
        <Consent searchParams={searchParams} />
      </Suspense>
    </FlowScreen>
  );
}

async function Consent({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const nextParam = (await searchParams).next;
  const next = safeNextPath(typeof nextParam === "string" ? nextParam : null);

  const supabase = await createClient();

  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  // 로그인하면 이 화면으로 돌아온다 (proxy가 보통 먼저 보낸다)
  if (!userId) redirect(`/login?${new URLSearchParams({ next: consentPath(next) })}`);

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("image_consent_at")
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    console.error("사진 보관 동의: 읽기 실패", error);
    return (
      <div className="flex items-center justify-between gap-3 px-5 py-2">
        <p role="alert">불러오지 못함</p>
        <RetryButton />
      </div>
    );
  }

  // 이미 동의했으면 다시 묻지 않는다 (다른 탭에서 동의함, 뒤로 가기로 옴).
  // profiles 행이 없으면 저장이 늘 아무것도 바꾸지 못하니 묻지 않고 보낸다. 행은 가입할 때 자동으로 만든다(DB-5)
  if (!profile || profile.image_consent_at) redirect(next);

  return (
    <>
      <div className="flex-1 px-5 pb-8">
        <ImageConsentText />
      </div>
      <ConsentForm next={next} here={consentPath(next)} laterHref={CONSENT_LATER_PATH} />
    </>
  );
}
