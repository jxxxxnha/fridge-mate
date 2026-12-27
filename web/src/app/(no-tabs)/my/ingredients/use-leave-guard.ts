import { useEffect, useEffectEvent, useRef } from "react";
import { useRouter } from "next/navigation";
import { canGoBackInApp } from "@/components/history-tracker";

// 저장하지 않은 변경이 있을 때 휴대폰의 뒤로 가기(버튼, 화면 밀기)도 바로 나가지 않고 묻게 한다.
//
// 브라우저의 뒤로 가기는 막을 수 없다. 그래서 바뀐 것이 생기면 같은 화면을 기록에 한 장 더 겹쳐 둔다.
// 뒤로 가면 겹친 한 장만 빠져 이 화면에 그대로 있고, 그때 묻는다.
// 탭이나 앱을 닫는 것은 묻지 않는다.

const PATH = "/my/ingredients";

// 겹쳐 둔 기록에 적는 이름. Next.js가 쓰는 이름(__NA 등)과 겹치지 않게 한다
const GUARD_KEY = "__fridgeMateLeaveGuard";

function isGuard(state: unknown): boolean {
  return (state as Record<string, unknown> | null)?.[GUARD_KEY] === true;
}

type Options = {
  /** 저장하지 않은 변경이 있다 */
  changed: boolean;
  saving: boolean;
  /** 묻는 창이 떠 있다. 이때 한 번 더 뒤로 가면 저장하지 않고 나간다 */
  asking: boolean;
  onAsk: () => void;
};

/** 돌려주는 leave는 묻지 않고 나간다. 겹쳐 둔 기록까지 함께 치운다 */
export function useLeaveGuard({ changed, saving, asking, onAsk }: Options): () => void {
  const router = useRouter();
  /** 지금 기록이 겹쳐 둔 것이다 */
  const guarded = useRef(false);
  const leaving = useRef(false);

  function goOut() {
    leaving.current = true;
    if (canGoBackInApp()) router.back();
    else router.replace("/my");
  }

  const handlePopState = useEffectEvent((event: PopStateEvent) => {
    // 이미 다른 화면으로 나가는 중이다
    if (window.location.pathname !== PATH) return;

    const popped = guarded.current && !isGuard(event.state);
    guarded.current = isGuard(event.state);
    if (!popped) return;

    // 나가기로 했거나, 고쳤다가 원래대로 돌려놓아 물을 것이 없으면 이어서 나간다
    if (leaving.current || !changed) goOut();
    // 저장하는 중이면 끝난 뒤 저절로 나간다
    else if (saving) return;
    else if (asking) goOut();
    else onAsk();
  });

  // 화면이 보일 때마다 새로 시작한다. 새로고침하거나 앞으로 가기로 오면 겹쳐 둔 기록에 있을 수 있다
  useEffect(() => {
    guarded.current = isGuard(window.history.state);
    leaving.current = false;
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  // 묻는 창을 닫고 계속 고치거나 저장에 실패하면 다시 겹쳐 둔다
  useEffect(() => {
    if (!changed || saving || asking || guarded.current || leaving.current) return;
    // 겹친 한 장이 빠질 때 브라우저가 겹치던 때의 스크롤 위치로 되돌리지 않게 한다 (기록마다 따로 정해진다)
    window.history.scrollRestoration = "manual";
    // 주소와 Next.js 값은 그대로 두고 우리 값만 더한다
    window.history.pushState({ ...window.history.state, [GUARD_KEY]: true }, "");
    window.history.scrollRestoration = "auto";
    guarded.current = true;
  }, [changed, saving, asking]);

  return function leave() {
    // 저장하는 사이에 이미 나갔다
    if (window.location.pathname !== PATH) return;
    leaving.current = true;
    // 겹친 한 장을 먼저 치운다. 나머지는 handlePopState가 이어서 한다
    if (guarded.current) window.history.back();
    else goOut();
  };
}
