import { Suspense } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/server";
import { signOut } from "./actions";

// 마이페이지 내용은 Layer 2에서 만든다.
// 지금은 로그인 확인용 임시 버튼(로그아웃, 로그인)만 둔다 (AUTH-1).
export default function MyPage() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
      <h1 className="text-xl font-semibold">마이페이지</h1>
      {/* 로그인 쿠키를 읽어야 해서 Suspense로 감싼다. 제목은 먼저 뜬다 */}
      <Suspense fallback={<div className="h-11" />}>
        <AccountButton />
      </Suspense>
    </div>
  );
}

async function AccountButton() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();

  if (!data?.claims) {
    return (
      <Link
        href="/login?next=/my"
        className="flex h-11 items-center rounded-lg border border-border px-4 text-base active:bg-muted"
      >
        로그인
      </Link>
    );
  }

  return (
    <form action={signOut}>
      <Button type="submit" variant="outline" className="h-11 px-4 text-base">
        로그아웃
      </Button>
    </form>
  );
}
