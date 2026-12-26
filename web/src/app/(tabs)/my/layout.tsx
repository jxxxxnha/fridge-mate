import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import { io } from "next/cache";
import {
  Bell,
  Camera,
  ChevronRight,
  ExternalLink,
  MessageSquare,
  Shield,
  SquarePlus,
  User,
  type LucideIcon,
} from "lucide-react";
import { monthOf, summarizeSaved, type SavedSummary } from "@/lib/consumption-calendar";
import { getTodayKST } from "@/lib/expiry";
import { parseFeedbackUrl } from "@/lib/feedback-url";
import { MY_CONSENT_PATH } from "@/lib/image-consent";
import { cn } from "@/lib/utils";
import { IngredientPrefsCard, IngredientPrefsFallback } from "./ingredient-prefs-card";
import { LogoutButton } from "./logout-button";
import { getMonthRecords, getMyAccount } from "./my-data";

// 마이페이지 틀 (MY-1, 시안 04): 프로필, 이번 달 냉털 성공, 소비 기록 캘린더(page.tsx), 재료 설정 카드, 메뉴, 로그아웃, 탈퇴.
// 캘린더의 달을 넘기면 페이지만 다시 그리고 이 틀은 그대로 둔다. 그래서 캘린더 말고는 여기에 둔다.
// 로그인하지 않은 사용자는 proxy가 로그인 화면으로 보내서 이 화면에 오지 않는다 (AUTH-2).

type MenuItem = { label: string; href: string | null; icon: LucideIcon; browserOnly?: boolean; newWindow?: boolean };

// 홈 화면에 추가한 앱에서는 숨긴다. 브라우저만 알아서 CSS로 가른다. 그래야 메뉴가 늦게 나타나 아래를 밀지 않는다.
// PC는 가리지 않는다. 키보드를 붙인 아이패드가 PC처럼 보여서 숨겨지기 때문이다. PC에서 누르면 그 화면이 "휴대폰 브라우저에서 가능"을 보여 준다
const BROWSER_ONLY = "[@media(display-mode:standalone)]:hidden";

// 시안 04의 메뉴 줄: 높이 56px, 아이콘 + 이름. 누를 때의 바탕은 화면 끝까지 닿고, 구분선은 안쪽에만 있다
const MENU_ROW = "-mx-4 flex h-14 items-center gap-3 px-5 text-[15px] font-semibold active:bg-ink/5";
const MENU_ICON = "size-5.5 shrink-0 text-ink-sub";

// 묶음 사이는 넓게, 묶음 안은 붙여서 놓는다 (DESIGN.md 1장). 한 묶음의 메뉴가 모두 숨겨지면 묶음째 빼서 빈 간격이 남지 않게 한다.
// 묶음마다 시안처럼 윗줄과 줄 사이 구분선만 있고 아랫줄은 없다. 묶음 사이에 줄이 두 개 겹치지 않고 간격만 보인다.
// 숨길 수 있는 메뉴(browserOnly)는 묶음 맨 앞에 둔다. 맨 끝이 숨겨지면 바로 위 줄의 구분선이 묶음 끝에 남는다
const MENU_GROUPS: MenuItem[][] = [
  // 설정. 재료 설정(MY-3)은 위의 재료 설정 카드에서 들어간다 (시안 04 v7)
  [
    { label: "알림 설정", href: "/my/notifications", icon: Bell }, // MY-2
    { label: "사진 보관 동의", href: MY_CONSENT_PATH, icon: Camera }, // PRIV-2
  ],
  // 안내
  [
    { label: "홈 화면 추가 방법", href: "/my/install", icon: SquarePlus, browserOnly: true }, // NOTI-6
    { label: "개인정보 처리방침", href: "/privacy", icon: Shield }, // PRIV-3
    // BETA-8. 주소는 환경 변수로 받는다. https:// 주소가 없으면 메뉴가 보이지 않는다
    {
      label: "피드백 남기기",
      href: parseFeedbackUrl(process.env.NEXT_PUBLIC_FEEDBACK_URL),
      icon: MessageSquare,
      newWindow: true,
    },
  ],
];

// 탈퇴 (MY-4). 로그아웃 아래에 흐린 글씨로 떨어뜨려 둔다 (DESIGN.md 5장 8번: 위험한 동작은 다른 버튼과 떨어뜨린다).
// 지우는 것을 보여 주고 한 번 더 확인받는 화면으로 간다 (no-tabs/my/withdraw).
const WITHDRAW_HREF = "/my/withdraw";

export default function MyLayout({ children }: LayoutProps<"/my">) {
  const groups = MENU_GROUPS.map((group) => group.filter(hasHref)).filter((group) => group.length > 0);

  return (
    // 탭 바(tab-bar.tsx)가 맨 아래에 비워 두는 공간까지 배경이 이어지게 그 높이만큼 아래로 늘린다. 그 높이를 바꾸면 여기도 같이 바꾼다
    <div className="-mb-[calc(4rem+env(safe-area-inset-bottom))] flex flex-1 flex-col bg-screen pb-[calc(4rem+env(safe-area-inset-bottom))] text-ink">
      <header className="flex h-15 items-center pl-5">
        <h1 className="text-[22px] font-extrabold">마이페이지</h1>
      </header>

      <div className="flex flex-col gap-3.5 px-4 pt-3 pb-8">
        {/*
          로그인 쿠키로 DB를 읽는 부분만 Suspense로 감싼다 (Cache Components).
          메뉴와 로그아웃은 기다리지 않고 바로 보인다. 기다리는 동안 프로필과 냉털 성공 카드 높이를 비워 둬서 아래가 밀리지 않게 한다
        */}
        <Suspense fallback={<AccountFallback />}>
          <AccountSummary />
        </Suspense>

        {children}

        {/* 재료 설정 카드도 DB를 읽어서 따로 기다린다. 기다리는 동안 칩이 한 줄씩일 때의 높이를 비워 둔다 */}
        <Suspense fallback={<IngredientPrefsFallback />}>
          <IngredientPrefsCard />
        </Suspense>

        {/* 재료 설정 카드와 메뉴 사이는 다른 묶음과 같은 14px (시안 v7) */}
        <div className="flex flex-col gap-6">
          {groups.map((group) => (
            <ul
              key={group[0].label}
              className={cn("border-t border-line", group.every((item) => item.browserOnly) && BROWSER_ONLY)}
            >
              {group.map((item) => (
                <li
                  key={item.label}
                  className={cn("border-b border-line last:border-b-0", item.browserOnly && BROWSER_ONLY)}
                >
                  <MenuLink item={item} />
                </li>
              ))}
            </ul>
          ))}

          <div className="flex flex-col gap-4">
            <div className="border-t border-line">
              <LogoutButton />
            </div>
            <Link
              href={WITHDRAW_HREF}
              className="-mx-4 flex h-11 items-center px-5 text-sm text-ink-sub active:bg-ink/5"
            >
              탈퇴
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

function MenuLink({ item }: { item: MenuItem & { href: string } }) {
  const Icon = item.icon;
  const content = (
    <>
      <Icon aria-hidden className={MENU_ICON} strokeWidth={1.8} />
      <span className="min-w-0 flex-1">
        {item.label}
        {item.newWindow && <span className="sr-only"> (새 창)</span>}
      </span>
    </>
  );

  if (item.newWindow) {
    return (
      <a href={item.href} target="_blank" rel="noopener noreferrer" className={MENU_ROW}>
        {content}
        <ExternalLink aria-hidden className="size-4.5 shrink-0 text-ink-muted" />
      </a>
    );
  }
  return (
    <Link href={item.href} className={MENU_ROW}>
      {content}
      <ChevronRight aria-hidden className="size-4.5 shrink-0 text-ink-muted" />
    </Link>
  );
}

function hasHref(item: MenuItem): item is MenuItem & { href: string } {
  return item.href !== null;
}

// 프로필과 이번 달 냉털 성공. 캘린더가 지난 달을 보여 줘도 냉털 성공은 늘 이번 달이다
async function AccountSummary() {
  await io();
  const currentMonth = monthOf(getTodayKST());
  const [account, records] = await Promise.all([getMyAccount(), getMonthRecords(currentMonth)]);

  return (
    <>
      {/* 닉네임도 로그인 방식도 모르면 줄을 통째로 뺀다. 빈칸이나 지어낸 이름을 보여 주지 않는다 */}
      {account && (account.nickname || account.loginLabel) && (
        <Profile nickname={account.nickname} loginLabel={account.loginLabel} />
      )}
      {/* 기록을 못 읽으면 0으로 보이지 않게 카드를 뺀다 */}
      {records && <SavedCard saved={summarizeSaved(records, currentMonth)} />}
    </>
  );
}

// 프로필 줄. 시안의 유리 원 대신 흰 원이다 (DESIGN.md 3장). 닉네임은 말줄임하지 않고 줄을 넘긴다
function Profile({ nickname, loginLabel }: { nickname: string | null; loginLabel: string | null }) {
  return (
    <div className="flex items-center gap-3 px-1">
      <span className="flex size-13 shrink-0 items-center justify-center rounded-full border border-line bg-card">
        <User aria-hidden className="size-6.5 text-ink-sub" strokeWidth={1.8} />
      </span>
      <p className="flex min-w-0 flex-col gap-0.5">
        {nickname && <span className="text-lg font-extrabold break-words break-keep">{nickname}</span>}
        {loginLabel && <span className="text-[13px] text-ink-sub">{loginLabel}</span>}
      </p>
    </div>
  );
}

// 이번 달 냉털 성공 (디자인 담당 결정 2026-12-25): 이번 달에 버리지 않고 다 쓴 재고 수. 누르는 곳은 없다.
// 그림은 최근에 다 쓴 재료 두 개 (시안: 40px, 30px)
function SavedCard({ saved }: { saved: SavedSummary }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-sm bg-saved px-4 py-3.5">
      <p className="flex flex-col gap-0.5">
        <span className="text-[13px] leading-5 font-semibold text-saved-ink">이번 달 냉털 성공</span>
        <span className="text-[22px] leading-8 font-extrabold tabular-nums">
          {saved.count} <span className="text-sm font-semibold">재료</span>
        </span>
      </p>
      {saved.photos.length > 0 && (
        <span className="flex shrink-0">
          {saved.photos.map((photo, index) => (
            <Image
              key={photo}
              src={photo}
              alt=""
              width={index === 0 ? 40 : 30}
              height={index === 0 ? 40 : 30}
              unoptimized
              className={index === 0 ? "size-10 object-contain" : "mt-2.5 size-7.5 object-contain"}
            />
          ))}
        </span>
      )}
    </div>
  );
}

// 프로필(52px)과 냉털 성공 카드(위아래 여백 28 + 제목 20 + 간격 2 + 숫자 32) 높이
function AccountFallback() {
  return (
    <>
      <div aria-hidden className="h-13" />
      <div aria-hidden className="h-20.5 rounded-sm bg-saved" />
    </>
  );
}
