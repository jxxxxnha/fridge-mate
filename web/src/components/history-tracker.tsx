"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";

// 뒤로 가기·닫기 버튼(BackButton)이 "이 앱 안에서 돌아갈 화면이 있는지" 알 수 있게 한다.
//
// 새 브라우저는 Navigation API의 canGoBack으로 정확히 안다.
// 예전 브라우저(Safari 26.1, Firefox 146 이하)에는 그 기능이 없고,
// history.length는 다른 사이트 기록과 앞으로 가기 기록까지 세서 쓸 수 없다.
// 그래서 이 탭에서 지금 화면이 우리 앱의 몇 번째 기록인지(0부터) 직접 세고, 기록(history.state)마다 적어 둔다.
//
// 번호를 정하는 규칙 (주소가 바뀔 때마다):
// - 지금 기록에 번호가 이미 있으면 그 번호. 뒤로·앞으로 가기와 새로고침이다.
//   Next.js 16.5는 이때 기록 내용을 그대로 둔다
//   (node_modules/next/dist/client/components/app-router-state.js의 preserveCustomHistoryState).
// - 없으면 새로 생긴 기록이다. 그 사이에 pushState가 불렸으면(링크·router.push) 앞 번호 + 1,
//   아니면(router.replace, 리다이렉트) 앞 번호 그대로.
//
// 모를 때는 항상 더 작은 쪽(돌아갈 곳 없음)으로 본다.
// 그러면 틀려도 fallback 화면으로 갈 뿐, 버튼이 아무 반응이 없거나 앱 밖으로 나가지 않는다.

// 기록에 적는 이름. Next.js가 쓰는 이름(__NA 등)과 겹치지 않게 한다.
const INDEX_KEY = "__fridgeMateIndex";

let currentIndex = 0;
let lastUrl: string | null = null;
let pushedSinceLastUrl = false;

// 새 기록이 생기는 순간을 알기 위해 pushState를 감싼다. 하는 일은 표시 하나뿐이고 동작은 그대로다.
// Next.js도 pushState를 감싸지만 (app-router.js) 어느 쪽이 바깥이든 호출마다 한 번씩 지나간다.
// #만 바꾸는 pushState처럼 화면 주소(경로와 ?값)가 그대로인 것은 세지 않는다.
// 세 버리면 아래 효과가 돌지 않은 채 표시만 남아, 다음 replace를 push로 잘못 센다.
if (typeof window !== "undefined") {
  const originalPushState = window.history.pushState;
  window.history.pushState = (...args: Parameters<History["pushState"]>) => {
    const [, , url] = args;
    if (url != null) {
      const next = new URL(url, window.location.href);
      if (
        next.pathname !== window.location.pathname ||
        next.search !== window.location.search
      ) {
        pushedSinceLastUrl = true;
      }
    }
    return originalPushState.apply(window.history, args);
  };
}

function readIndex(state: unknown): number | undefined {
  const value = (state as Record<string, unknown> | null)?.[INDEX_KEY];
  return typeof value === "number" ? value : undefined;
}

export function canGoBackInApp() {
  const { navigation } = window as Window & {
    navigation?: { canGoBack: boolean };
  };
  if (navigation) return navigation.canGoBack;
  return currentIndex > 0;
}

// 루트 레이아웃에 한 번 둔다. 화면에는 아무것도 그리지 않는다.
export function HistoryTracker() {
  const url = `${usePathname()}?${useSearchParams()}`;

  // Next.js가 기록을 쓴 뒤(useInsertionEffect)에 돌기 때문에 Next.js 값 위에 더할 수 있다.
  useEffect(() => {
    // 같은 주소로 다시 불린 경우(개발 모드의 두 번 실행 등)는 세지 않는다.
    if (url === lastUrl) return;

    const known = readIndex(window.history.state);
    if (known !== undefined) currentIndex = known;
    else if (lastUrl === null) currentIndex = 0; // 이 탭에서 처음 연 화면
    else if (pushedSinceLastUrl) currentIndex += 1;

    lastUrl = url;
    pushedSinceLastUrl = false;

    if (known === undefined) {
      // Next.js 값(__NA 등)은 그대로 두고 우리 값만 더한다.
      // __NA가 있으면 Next.js는 이 replaceState를 그대로 통과시킨다 (주소도 그대로다).
      window.history.replaceState(
        { ...window.history.state, [INDEX_KEY]: currentIndex },
        "",
      );
    }
  }, [url]);

  return null;
}
