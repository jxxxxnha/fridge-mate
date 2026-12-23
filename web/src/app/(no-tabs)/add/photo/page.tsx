import { Suspense, type ReactNode } from "react";
import { redirect } from "next/navigation";
import { BackButton } from "@/components/back-button";
import { RetryButton } from "@/components/retry-button";
import { consentPath } from "@/lib/image-consent";
import { isSourceType } from "@/lib/source-type";
import { createClient } from "@/lib/supabase/server";
import { PhotoTitle } from "./photo-title";
import { PhotoUploader } from "./photo-uploader";

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

// 사진 찍기와 올리기 화면 (ADD-3).
// 등록 방식 선택(/add)에서 source_type=receipt 또는 photo를 붙여서 온다.
// 사진 보관에 동의하지 않았으면 동의 화면으로 보낸다 (PRIV-2).
export default function AddPhotoPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="flex h-14 items-center gap-1 px-2">
        <BackButton fallback="/add" />
        {/*
          주소로 바로 들어오면 source_type을 미리 알 수 없어서 Suspense로 감싼다.
          앱 안에서 넘어올 때는 주소를 이미 알고 있어 fallback 없이 바로 제목이 뜬다.
        */}
        <Suspense fallback={<h1 className="text-lg font-semibold">사진 등록</h1>}>
          <PhotoTitle />
        </Suspense>
      </header>
      {/*
        올리기 부분도 주소의 source_type을 읽어서 같은 이유로 Suspense로 감싼다.
        동의 여부를 확인한 뒤에 그린다. 같이 그리면 동의 화면으로 넘어가기 전에 사진 고르기가 잠깐 보인다
      */}
      <Suspense>
        <ConsentGate searchParams={searchParams}>
          <PhotoUploader />
        </ConsentGate>
      </Suspense>
    </div>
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
    <div className="flex items-center justify-between gap-3 p-4">
      <p role="alert">불러오지 못함</p>
      <RetryButton />
    </div>
  );
}
