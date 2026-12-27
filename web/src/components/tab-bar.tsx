"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, House, Plus, Refrigerator, User } from "lucide-react";
import { endFirstHome, HOME_PATH, useFirstHome } from "@/lib/first-home";
import { cn } from "@/lib/utils";

const TABS = [
  { href: HOME_PATH, alsoAt: null, label: "홈", icon: House },
  // 장보기(/shopping)는 내 냉장고의 화면이다
  { href: "/fridge", alsoAt: "/shopping", label: "내 냉장고", icon: Refrigerator },
  // 레시피 넘겨 보기(/discover)도 레시피 탭의 화면이다
  { href: "/recipes", alsoAt: "/discover", label: "레시피", icon: BookOpen },
  { href: "/my", alsoAt: null, label: "마이페이지", icon: User },
] as const;

// 등록 버튼(+)은 IA대로 홈과 내 냉장고에만 보인다.
const ADD_BUTTON_PATHS = [HOME_PATH, "/fridge", "/fridge/room", "/fridge/list"];

// 하단 탭 바와 오른쪽 아래 등록 버튼.
// 지금 주소를 읽어야 해서 브라우저에서 도는 컴포넌트("use client")로 만든다.
// 앱을 열고 처음 보는 홈에서는 둘 다 숨겨 닫힌 냉장고 문만 보이게 한다 (DESIGN-4, lib/first-home.ts).
// 홈 화면은 문이 화면에 고정돼 있어서 아래 빈 공간도 필요 없다
export function TabBar() {
  const pathname = usePathname();
  const firstHome = useFirstHome() && pathname === HOME_PATH;
  const showAddButton = ADD_BUTTON_PATHS.includes(pathname);

  // 홈보다 먼저 탭 바가 있는 다른 화면을 보면, 그 뒤 홈은 처음 보는 홈이 아니다
  useEffect(() => {
    if (pathname !== HOME_PATH) endFirstHome();
  }, [pathname]);

  if (firstHome) return null;

  return (
    <>
      {/*
        화면 맨 아래에 탭 바(와 등록 버튼)만큼 빈 공간을 둔다.
        탭 바는 화면에 고정돼 떠 있어서, 이 공간이 없으면 목록 마지막 줄이 그 밑에 깔린다.
        등록 버튼이 있는 화면은 버튼 높이(3.5rem)와 간격(1rem)만큼 더 비운다.
      */}
      <div
        aria-hidden
        className={cn(
          "shrink-0",
          showAddButton
            ? "h-[calc(8.5rem+env(safe-area-inset-bottom))]"
            : "h-[calc(4rem+env(safe-area-inset-bottom))]",
        )}
      />

      {/* data-tab-bar, data-add-button: 냉장고 털기 중에는 탭 바를 장면과 같이 어둡게 하고 + 버튼을 숨긴다 (globals.css의 fm-*) */}
      <div data-tab-bar className="fixed inset-x-0 bottom-0 z-10 mx-auto w-full max-w-[480px]">
        {showAddButton && (
          <Link
            data-add-button
            href="/add"
            aria-label="식재료 등록"
            className="absolute right-4 bottom-full mb-4 flex size-14 items-center justify-center rounded-full bg-main text-main-foreground shadow-lg active:bg-main/90"
          >
            <Plus className="size-7" />
          </Link>
        )}

        <nav
          aria-label="하단 탭"
          className="border-t border-line-strong bg-background pb-[env(safe-area-inset-bottom)]"
        >
          <ul className="flex h-16">
            {TABS.map(({ href, alsoAt, label, icon: Icon }) => {
              const active =
                pathname === href || pathname.startsWith(`${href}/`) ||
                (alsoAt !== null && (pathname === alsoAt || pathname.startsWith(`${alsoAt}/`)));
              return (
                <li key={href} className="flex-1">
                  <Link
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex h-full flex-col items-center justify-center gap-1 text-xs active:bg-muted",
                      active
                        ? "font-bold text-ink"
                        : "font-medium text-ink-muted",
                    )}
                  >
                    <Icon className="size-6" />
                    {label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
    </>
  );
}
