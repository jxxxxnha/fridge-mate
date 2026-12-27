"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "cn";
import { markSceneReady, takeDoorEntry } from "@/lib/door-opening";

type ScenePagerProps = {
  pageCount: number;
  /** 방금 등록한 재료가 있는 맨 앞 장. 등록을 마치고 들어올 때 이 장을 펴서 튀어나오는 것이 보이게 한다 (scene-items.tsx) */
  startPage: number | null;
  /** 주소의 ?added=1을 지운다. 새로 고치거나 다른 화면에 다녀와도 다시 튀어나오지 않게 한다 */
  clearAdded: boolean;
  children: ReactNode;
};

// 냉장고 안 장면을 옆으로 넘기는 틀. 장(ScenePage)이 둘 이상이면 손가락으로 밀어 한 장씩 넘기고,
// 개수 줄 바로 위 가운데의 점으로 지금 장을 보여 준다 (점 자리는 fridge-scene.tsx가 늘 비워 둔다).
// 넘기기는 브라우저의 가로 스크롤과 스냅(한 장씩 멈춤)만 쓰고 손가락 움직임을 직접 계산하지 않는다.
// 재료를 누르려다 밀면 브라우저가 누름을 취소해서 상세로 가지 않는다. 끝 장에서 더 밀어도 튕기지 않는다.
// 털기 중에는 넘기지 못한다 (globals.css의 data-scene-phase). 털기를 누르면 shake-button.tsx가 첫 장으로 되돌린다
export function ScenePager({ pageCount, startPage, clearAdded, children }: ScenePagerProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(startPage ?? 0);
  // 보던 장. 재료 상세에 다녀오면 Next.js가 숨겨 둔 화면을 다시 보여 주는데(Activity),
  // 숨기는 동안 브라우저가 가로 위치를 처음으로 되돌려도 보던 장으로 돌아온다. 그사이 장이 줄었으면 마지막 장이다
  const lastPage = useRef(startPage ?? 0);
  const mounted = useRef(false);

  // 그리기 전에 장을 맞춘다. 늦으면 첫 장이 잠깐 보였다가 넘어간다
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const shown = Math.round(element.scrollLeft / element.clientWidth);
    // 홈 [냉장고 열기]로 들어오면 문 뒤에 늘 첫 장이 보인다
    if (takeDoorEntry()) lastPage.current = 0;
    // 주소로 바로 열 때 화면 코드가 늦게 돌면, 그 전에 이미 밀어서 넘긴 장이 있을 수 있다. 첫 장으로 끌고 가지 않고 그대로 둔다
    else if (!mounted.current && element.scrollLeft > 0) lastPage.current = shown;
    // 등록을 마치고 들어오면(주소에 ?added=1) 새 재료가 있는 장을 편다. 냉장고 안을 이미 봤으면
    // Next.js가 숨겨 둔 화면을 다시 쓰므로(Activity) 위 useState·useRef의 처음 값으로는 옮겨지지 않는다.
    // 주소의 ?added=1은 그리자마자 지우니(아래 clearAdded), 상세에 다녀오거나 탭으로 오면 보던 장 그대로다
    else if (startPage !== null && new URLSearchParams(window.location.search).get("added") === "1") {
      lastPage.current = startPage;
    }
    mounted.current = true;
    const target = Math.min(lastPage.current, pageCount - 1);
    if (shown !== target) element.scrollLeft = target * element.clientWidth;
    setPage(target);
    // 보이는 장의 재료 그림이 다 뜨면 문을 연다 (문으로 들어오지 않았으면 아무 일도 없다)
    const images = element.querySelectorAll<HTMLImageElement>(`[data-scene-page="${target}"] img`);
    void Promise.all(Array.from(images, (image) => image.decode().catch(() => undefined))).then(markSceneReady);
  }, [pageCount, startPage]);

  // 넘길 장이 없는 쪽으로 미는 몸짓(첫 장에서 오른쪽, 끝 장에서 왼쪽, 털기 중)은 막는다.
  // 그대로 두면 크롬이 그 몸짓을 뒤로·앞으로 가기로 받아, 상세에 다녀온 뒤 끝 장을 더 밀면 그 상세로 다시 가 버린다.
  // 첫 움직임에서 정하고, 장을 넘기는 몸짓과 위아래 몸짓은 그대로 둔다. React의 onTouchMove로는 막을 수 없어 직접 단다
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    let start: { x: number; y: number } | null = null;
    let block: boolean | null = null;
    const onStart = (event: TouchEvent) => {
      start = { x: event.touches[0].clientX, y: event.touches[0].clientY };
      block = null;
    };
    const onMove = (event: TouchEvent) => {
      if (block === null && start) {
        const dx = event.touches[0].clientX - start.x;
        const dy = event.touches[0].clientY - start.y;
        if (Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
        const end = element.scrollWidth - element.clientWidth;
        const locked = element.closest("[data-scene-phase]") !== null;
        const outward = (dx > 0 && element.scrollLeft <= 0.5) || (dx < 0 && element.scrollLeft >= end - 0.5);
        block = Math.abs(dx) > Math.abs(dy) && (locked || outward);
      }
      if (block && event.cancelable) event.preventDefault();
    };
    element.addEventListener("touchstart", onStart, { passive: true });
    element.addEventListener("touchmove", onMove, { passive: false });
    return () => {
      element.removeEventListener("touchstart", onStart);
      element.removeEventListener("touchmove", onMove);
    };
  }, []);

  // 방금 등록한 재료는 한 번만 튀어나온다. 다 튀어나오면 표시를 지워서,
  // 상세에 다녀와 숨겨 둔 화면이 다시 보일 때(Activity) 브라우저가 움직임을 처음부터 다시 틀지 않게 한다
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const popped = (event: AnimationEvent) => {
      if (event.animationName === "fm-pop" && event.target instanceof Element) {
        event.target.closest(".fm-new")?.classList.remove("fm-new");
      }
    };
    element.addEventListener("animationend", popped);
    return () => element.removeEventListener("animationend", popped);
  }, []);

  useEffect(() => {
    if (!clearAdded) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("added");
    window.history.replaceState(null, "", url);
  }, [clearAdded]);

  const current = Math.min(page, pageCount - 1);

  return (
    <>
      <div
        ref={scroller}
        data-scene-scroller
        onScroll={(event) => {
          const element = event.currentTarget;
          const next = Math.round(element.scrollLeft / element.clientWidth);
          lastPage.current = next;
          setPage(next);
        }}
        className="absolute inset-0 flex snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </div>
      {pageCount > 1 && (
        // 눌러서 넘기는 버튼이 아니라 보여 주기만 한다. 읽기 프로그램은 장과 상관없이 재료를 차례로 읽는다
        <div
          aria-hidden
          className="fm-hide-on-pour pointer-events-none absolute inset-x-0 z-10 flex h-2 items-center justify-center gap-1.5"
          style={{ bottom: "calc(179px + env(safe-area-inset-bottom, 0px))" }}
        >
          {Array.from({ length: pageCount }, (_, index) => (
            <span
              key={index}
              className={cn("size-1.5 rounded-full", index === current ? "bg-door-ink" : "bg-door-ink/30")}
            />
          ))}
        </div>
      )}
    </>
  );
}
