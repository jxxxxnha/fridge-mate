import { Suspense } from "react";
import { redirect } from "next/navigation";
import { io } from "next/cache";
import { RetryButton } from "@/components/retry-button";
import { isInviteRequired } from "@/lib/beta-invite";
import { safeNextPath } from "@/lib/safe-next-path";
import { createClient } from "@/lib/supabase/server";
import { InviteForm } from "./invite-form";

// 베타 초대 코드 입력 (BETA-6, 결정 로그 L2-4).
// 로그인했지만 코드를 넣지 않은 사람을 로그인 콜백(auth/callback)과 proxy가 여기로 보낸다. ?next=는 가려던 화면이다.
// 코드를 넣기 전에는 다른 화면으로 가지 못한다 (proxy). 실수로 만든 계정이면 로그아웃하거나 탈퇴할 수 있다.
export default function InvitePage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="flex h-14 items-center px-4">
        <h1 className="text-lg font-semibold">초대 코드</h1>
      </header>
      {/* 초대 여부와 주소의 ?next=는 요청 때 읽으므로 Suspense로 감싼다 (Cache Components) */}
      <Suspense fallback={<p className="px-4 text-muted-foreground">불러오는 중</p>}>
        <Invite searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Invite({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const nextParam = (await searchParams).next;
  const next = safeNextPath(typeof nextParam === "string" ? nextParam : null);

  // 코드를 받지 않는 환경(미리보기 등)이면 바로 보낸다
  if (!isInviteRequired()) redirect(next);

  // 로그인 확인(getClaims)이 안에서 지금 시각을 읽는다. 화면을 미리 그릴 때 그 뒤 요청이 끊겨 "읽기 실패"가 되므로
  // 실제 요청이 왔을 때만 이 아래를 실행한다 (냉장고 탭 layout과 같은 처리. Next.js 문서: io)
  await io();
  const supabase = await createClient();

  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  // 로그인하면 콜백이 초대 여부를 보고 다시 여기로 보낸다. 그래서 가려던 화면(next)만 넘긴다.
  // /invite를 넘기면 돌아갈 주소 검사(safeNextPath)에서 빠져 가려던 화면을 잃는다
  if (!userId) redirect(`/login?${new URLSearchParams({ next })}`);

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("invited_at")
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    console.error("초대 코드: 읽기 실패", error);
    return (
      <div className="flex items-center justify-between gap-3 p-4">
        <p role="alert">불러오지 못함</p>
        <RetryButton />
      </div>
    );
  }

  // 이미 넣었으면 다시 묻지 않는다 (다른 탭에서 넣음, 뒤로 가기로 옴).
  // 토큰에 표시가 아직 없어도 proxy가 DB를 보고 통과시키고 토큰을 새로 받는다
  if (profile?.invited_at) redirect(next);

  // profiles 행이 없으면 코드를 넣어도 늘 실패한다(P0002). 행은 가입할 때 자동으로 만든다(DB-5).
  // next로 보내면 proxy가 다시 여기로 보내 같은 화면이 반복되니, 여기서 멈추고 나갈 길만 준다
  return <InviteForm next={next} broken={!profile} />;
}
