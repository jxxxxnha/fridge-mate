import { Suspense, type ReactNode } from "react";
import { redirect } from "next/navigation";
import { FlowScreen } from "@/components/flow-screen";
import { RetryButton } from "@/components/retry-button";
import { consentPath } from "@/lib/image-consent";
import { isSourceType, UNKNOWN_SOURCE_LABEL } from "@/lib/source-type";
import { createClient } from "@/lib/supabase/server";
import { PhotoTitle } from "./photo-title";
import { PhotoUploader } from "./photo-uploader";

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

// 사진 찍기와 올리기 화면 (ADD-3, 시안 07).
// 등록 방식 선택(/add)에서 source_type=receipt, photo, order_capture 가운데 하나를 붙여서 온다.
// 사진 보관에 동의하지 않았으면 동의 화면으로 보낸다 (PRIV-2).
// 위쪽 줄은 올리기 부분(PhotoUploader)이 같이 그린다. 분석 중에는 뒤로 가기가 X로 바뀌기 때문이다.
export default function AddPhotoPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    // 동의 여부를 확인한 뒤에 그린다. 같이 그리면 동의 화면으로 넘어가기 전에 사진 고르기가 잠깐 보인다.
    // 기다리는 동안에는 위쪽 줄만 먼저 보인다
    <Suspense fallback={<TitleOnly />}>
      <ConsentGate searchParams={searchParams}>
        <PhotoUploader />
      </ConsentGate>
    </Suspense>
  );
}

// 위쪽 줄만 있는 화면. 주소로 바로 들어오면 source_type을 미리 알 수 없어서 제목도 Suspense로 감싼다.
// 앱 안에서 넘어올 때는 주소를 이미 알고 있어 기다리지 않고 바로 맞는 제목이 뜬다
function TitleOnly({ children }: { children?: ReactNode }) {
  return (
    <FlowScreen
      fallback="/add"
      title={
        <Suspense fallback={UNKNOWN_SOURCE_LABEL}>
          <PhotoTitle />
        </Suspense>
      }
    >
      {children}
    </FlowScreen>
  );
}

// 동의 여부의 기준은 profiles.image_consent_at 하나다 (PRIV-2).
// 동의가 확인된 경우에만 사진 고르기를 그린다. 확인하지 못하면(로그인 정보 없음, 읽기 실패, profiles 행 없음)
// 업로더를 내주지 않고 오류와 [다시 시도]를 보여 준다.
// 동의하지 않은 사람의 사진은 보관함 올리기 규칙과 분석 API가 따로 막는다(마이그레이션 20261216120000, analyze/route.ts).
// 여기서는 막힐 걸 알면서 사진을 찍게 하지 않으려고 먼저 동의 화면으로 보낸다
async function ConsentGate({
  searchParams,
  children,
}: {
  searchParams: SearchParams;
  children: ReactNode;
}) {
  const supabase = await createClient();

  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  // 보통은 proxy가 로그인 화면으로 먼저 보낸다(AUTH-2). 인증 서버 장애로 proxy가 통과시킨 경우가 여기로 온다
  if (!userId) return <ConsentCheckFailed />;

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("image_consent_at")
    .eq("id", userId)
    .maybeSingle();
  if (error || !profile) {
    console.error("사진 등록: 동의 여부 확인 실패", error ?? "profiles 행 없음");
    return <ConsentCheckFailed />;
  }
  if (profile.image_consent_at === null) {
    // 동의하면 같은 종류의 사진 화면으로 돌아온다
    const sourceType = (await searchParams).source_type;
    const next = isSourceType(sourceType) ? `/add/photo?source_type=${sourceType}` : "/add/photo";
    redirect(consentPath(next));
  }
  return children;
}

// 오류는 원인 + 다음 행동 (DESIGN.md 2장)
function ConsentCheckFailed() {
  return (
    <TitleOnly>
      <div className="flex items-center justify-between gap-3 px-5 py-2">
        <p role="alert">불러오지 못함</p>
        <RetryButton />
      </div>
    </TitleOnly>
  );
}
