import { Suspense } from "react";
import { redirect } from "next/navigation";
import { io } from "next/cache";
import { BackButton } from "@/components/back-button";
import { RetryButton } from "@/components/retry-button";
import { createClient } from "@/lib/supabase/server";
import { NotificationSettings } from "./notification-settings";

// 알림 설정 (MY-2): /my/notifications. 마이페이지의 [알림 설정]에서 온다.
// 이 기기에서 받는지는 기기마다 다르고, 알림 종류별 켜기·끄기와 시각, 시작 일수는 계정에 하나라 모든 기기에 같이 적용된다.
export default function NotificationSettingsPage() {
  return (
    <div className="flex flex-1 flex-col">
      <header className="flex h-14 items-center gap-1 px-2">
        <BackButton fallback="/my" />
        <h1 className="text-lg font-semibold">알림 설정</h1>
      </header>
      {/* 저장된 값은 요청 때 DB에서 읽으므로 Suspense로 감싼다 (Cache Components) */}
      <Suspense fallback={<p className="px-4 text-muted-foreground">불러오는 중</p>}>
        <Settings />
      </Suspense>
    </div>
  );
}

async function Settings() {
  // 로그인 확인(getClaims)이 안에서 지금 시각을 읽어서, 실제 요청이 왔을 때만 아래를 실행한다 (마이페이지 닉네임과 같은 이유)
  await io();
  const supabase = await createClient();

  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  // 로그인하면 이 화면으로 돌아온다 (proxy가 보통 먼저 보낸다)
  if (!userId) redirect(`/login?${new URLSearchParams({ next: "/my/notifications" })}`);

  const { data: profile, error } = await supabase
    .from("profiles")
    // 칸 이름을 한 문자열로 써야 타입이 칸마다 맞춰진다
    .select(
      "notify_hour, notify_days_before, expiry_notify_enabled, recipe_notify_enabled, breakfast_notify_enabled, breakfast_notify_hour, lunch_notify_enabled, lunch_notify_hour, dinner_notify_enabled, dinner_notify_hour",
    )
    .eq("id", userId)
    .maybeSingle();

  // profiles 행은 가입할 때 자동으로 만든다 (DB-5). 없으면 저장할 곳도 없으니 읽기 실패와 같게 본다
  if (error || !profile) {
    console.error("알림 설정: 읽기 실패", error?.code ?? "profiles 행 없음");
    return (
      <div className="flex items-center justify-between gap-3 px-4">
        <p role="alert">불러오지 못함</p>
        <RetryButton />
      </div>
    );
  }

  return <NotificationSettings prefs={profile} />;
}
