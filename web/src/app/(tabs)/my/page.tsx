import { Suspense } from "react";
import Link from "next/link";
import { io } from "next/cache";
import { ChevronRight, ExternalLink } from "lucide-react";
import { parseFeedbackUrl } from "@/lib/feedback-url";
import { createClient } from "@/lib/supabase/server";
import { LogoutButton } from "./logout-button";

// 마이페이지 틀 (MY-1). 닉네임, 메뉴, 로그아웃, 탈퇴 자리를 둔다.
// 메뉴가 열 화면은 각 작업에서 만든다. 화면이 생기면 아래 href에 주소를 넣는다. 비어 있는(null) 메뉴는 보이지 않는다.
// 로그인하지 않은 사용자는 proxy가 로그인 화면으로 보내서 이 화면에 오지 않는다 (AUTH-2).

type MenuItem = { label: string; href: string | null; browserOnly?: boolean; newWindow?: boolean };

// 홈 화면에 추가한 앱에서는 숨긴다. 브라우저만 알아서 CSS로 가른다. 그래야 메뉴가 늦게 나타나 아래를 밀지 않는다.
// PC는 가리지 않는다. 키보드를 붙인 아이패드가 PC처럼 보여서 숨겨지기 때문이다. PC에서 누르면 그 화면이 "휴대폰 브라우저에서 가능"을 보여 준다
const BROWSER_ONLY = "[@media(display-mode:standalone)]:hidden";

const MENU_ROW = "flex h-12 items-center justify-between gap-4 px-4 active:bg-muted";

// 묶음 사이는 넓게, 묶음 안은 붙여서 놓는다 (DESIGN.md 1장). 한 묶음의 메뉴가 모두 숨겨지면 묶음째 빼서 빈 간격이 남지 않게 한다.
const MENU_GROUPS: MenuItem[][] = [
  // 설정
  [
    { label: "알림 설정", href: "/my/notifications" }, // MY-2
    { label: "재료 설정", href: "/my/ingredients" }, // MY-3
  ],
  // 안내
  [
    { label: "홈 화면 추가 방법", href: "/my/install", browserOnly: true }, // NOTI-6
    { label: "개인정보 처리방침", href: "/privacy" }, // PRIV-3
    // BETA-8. 주소는 환경 변수로 받는다. https:// 주소가 없으면 메뉴가 보이지 않는다
    { label: "피드백 남기기", href: parseFeedbackUrl(process.env.NEXT_PUBLIC_FEEDBACK_URL), newWindow: true },
  ],
];

// 탈퇴 (MY-4). 로그아웃 아래에 흐린 글씨로 떨어뜨려 둔다 (DESIGN.md 5장 8번: 위험한 동작은 다른 버튼과 떨어뜨린다).
// 지우는 것을 보여 주고 한 번 더 확인받는 화면으로 간다 (no-tabs/my/withdraw).
const WITHDRAW: MenuItem = { label: "탈퇴", href: "/my/withdraw" };

export default function MyPage() {
  const groups = MENU_GROUPS.map((group) => group.filter(hasHref)).filter((group) => group.length > 0);

  return (
    <div className="flex flex-1 flex-col">
      <header className="flex h-14 items-center px-4">
        <h1 className="text-lg font-semibold">마이페이지</h1>
      </header>

      <div className="flex flex-col gap-6 pt-2">
        {/*
          로그인 쿠키로 DB를 읽는 닉네임만 Suspense로 감싼다 (Cache Components).
          메뉴와 로그아웃은 닉네임과 상관없으니 기다리지 않고 바로 보인다.
          기다리는 동안 닉네임 한 줄 높이(text-xl = h-7)를 비워 두어, 닉네임이 뜰 때 메뉴가 아래로 밀리지 않게 한다.
        */}
        <Suspense fallback={<div aria-hidden className="h-7" />}>
          <Nickname />
        </Suspense>

        {groups.map((group) => (
          <ul
            key={group[0].label}
            className={group.every((item) => item.browserOnly) ? BROWSER_ONLY : undefined}
          >
            {group.map((item) => (
              <li key={item.label} className={item.browserOnly ? BROWSER_ONLY : undefined}>
                {item.newWindow ? (
                  <a href={item.href} target="_blank" rel="noopener noreferrer" className={MENU_ROW}>
                    <span>
                      {item.label}
                      <span className="sr-only"> (새 창)</span>
                    </span>
                    <ExternalLink aria-hidden className="size-5 shrink-0 text-muted-foreground" />
                  </a>
                ) : (
                  <Link href={item.href} className={MENU_ROW}>
                    {item.label}
                    <ChevronRight aria-hidden className="size-5 shrink-0 text-muted-foreground" />
                  </Link>
                )}
              </li>
            ))}
          </ul>
        ))}

        <div className="flex flex-col gap-4">
          <LogoutButton />
          {hasHref(WITHDRAW) && (
            <Link
              href={WITHDRAW.href}
              className="flex h-11 items-center px-4 text-sm text-muted-foreground active:bg-muted"
            >
              {WITHDRAW.label}
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

// 닉네임이 없으면 줄을 통째로 뺀다. 빈칸이나 지어낸 이름을 보여 주지 않는다.
async function Nickname() {
  const nickname = await getNickname();
  if (!nickname) return null;
  return <p className="truncate px-4 text-xl font-semibold">{nickname}</p>;
}

function hasHref(item: MenuItem): item is MenuItem & { href: string } {
  return item.href !== null;
}

/**
 * profiles의 닉네임. 가입할 때 카카오·구글이 준 이름이 들어간다 (DB-5).
 * 없거나, 공백뿐이거나, 읽지 못하면 null. 닉네임을 못 읽어도 메뉴와 로그아웃은 보여야 하니 오류를 내지 않는다.
 */
async function getNickname(): Promise<string | null> {
  // 로그인 확인(getClaims)이 안에서 지금 시각을 읽는다 (로그인 만료 확인).
  // 화면을 미리 그릴 때(partialPrefetching)는 로그인 쿠키까지 읽히는데, 그 뒤에 시각을 읽으면 Next.js가 경고를 낸다.
  // 그래서 실제 요청이 왔을 때만 이 아래를 실행한다 (Next.js 문서: io, "Synchronous IO after request data")
  await io();
  const supabase = await createClient();

  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return null;

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("nickname")
    .eq("id", userId)
    .maybeSingle();
  if (error) {
    console.error("마이페이지: 닉네임 조회 실패", error);
    return null;
  }
  return profile?.nickname?.trim() || null;
}
