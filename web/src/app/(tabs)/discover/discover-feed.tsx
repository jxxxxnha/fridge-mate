"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "cn";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { withoutHidden } from "@/lib/discover-cards";
import type { DiscoverRecipe, DiscoverResult } from "@/lib/recipe-recommendation-data";
import { recipesPath } from "@/lib/recipes-path";
import { onboardingPath } from "@/lib/safe-next-path";
import { DiscoverCard, DiscoverCardSkeleton, DiscoverNotice } from "./discover-card";
import { DiscoverFrame } from "./discover-frame";

// 남은 카드가 이만큼이면 다음 10개를 받는다
const LOAD_AHEAD = 4;
// 다음 사진을 이만큼 미리 받는다. 한 장에 10MB가 넘는 사진도 있어서 많이 받아 두지 않는다
const PHOTOS_AHEAD = 2;
// 방문 기록(history.state)에 적어 두는 이름. 지금 보는 카드까지 본 카드를 적는다
const SEEN_KEY = "discoverSeen";
// 카드를 넘기고 이만큼 멈추면 적는다. Safari는 방문 기록을 짧은 사이에 많이 고치면 오류를 낸다 (30초에 100번)
const SAVE_DELAY_MS = 500;

// 레시피 탭의 [넘겨 보기]로 새로 열면 처음부터 시작하고, 뒤로 가기로 돌아오면 보던 카드 그대로다.
// Next.js가 화면을 숨겨 두고 상태를 남기므로(Activity) 새로 연 방문을 구분해야 한다 (재료 설정과 같은 방법)
export function DiscoverFeed({ initial }: { initial: DiscoverResult }) {
  const { bfcacheId } = useRouter();
  return <Visit key={bfcacheId} initial={initial} />;
}

const subscribe = () => () => {};

/** 이 방문 기록에 적어 둔 본 카드. 처음 한 번만 읽는다. 새로 연 방문이면 null */
function useSeenCards(): DiscoverRecipe[] | null {
  const [read] = useState(() => {
    let seen: DiscoverRecipe[] | null | undefined;
    return () => {
      if (seen === undefined) {
        const saved: unknown = window.history.state?.[SEEN_KEY];
        seen = Array.isArray(saved) && saved.length > 0 ? saved : null;
      }
      return seen;
    };
  });
  return useSyncExternalStore(subscribe, read, () => null);
}

/** 지금 보는 카드까지 방문 기록에 적는다. Next.js가 쓰는 값은 그대로 둔다 */
function saveSeenCards(seen: DiscoverRecipe[]) {
  window.history.replaceState({ ...window.history.state, [SEEN_KEY]: seen }, "");
}

// 새로고침하거나, 다른 화면에서 재고나 재료 설정을 저장하고 뒤로 오면 화면을 처음부터 다시 그린다.
// 이때는 방문 기록에 적어 둔 카드로 되살린다. 그 사이 못 먹는 재료를 골랐으면 그 재료가 든 카드는 뺀다
function Visit({ initial }: { initial: DiscoverResult }) {
  const seen = useSeenCards();
  if (seen) {
    const { cards, index } = withoutHidden(seen, seen.length - 1, initial.hidden_ids, initial.alternative_ingredients);
    if (cards.length > 0) {
      return <Feed key="seen" initial={{ ...initial, recipes: cards, has_more: true }} restoredAt={index} />;
    }
  }
  return <Feed key="new" initial={initial} />;
}

// 넘기기는 브라우저의 세로 스크롤과 스냅(한 장씩 멈춤)만 쓰고 손가락 움직임을 직접 계산하지 않는다 (scene-pager.tsx와 같다).
// 밀지 못하는 사람은 위쪽 줄의 버튼이나 키보드의 위아래·Page Up·Page Down으로 넘긴다.
// 지금 카드만 읽히고 나머지는 inert라서, 화면 읽기 프로그램도 한 장씩 본다. 버튼이나 키보드로 넘기면 새 이름을 읽어 준다
function Feed({
  initial,
  restoredAt = null,
}: {
  initial: DiscoverResult;
  /** 본 카드만 들고 시작할 때 처음 펼 카드의 순서. 그 뒤를 바로 받는다. 새로 연 방문이면 null */
  restoredAt?: number | null;
}) {
  const start = restoredAt ?? 0;
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [cards, setCards] = useState(initial.recipes);
  const [hasMore, setHasMore] = useState(initial.has_more);
  const [needsOnboarding, setNeedsOnboarding] = useState(initial.needs_onboarding);
  /** 이어 받지 못한 까닭 */
  const [problem, setProblem] = useState<"failed" | "signed_out" | null>(null);
  // 지금 보는 카드의 순서. cards.length면 맨 끝의 불러오는 자리다
  const [current, setCurrent] = useState(start);
  const [announces, setAnnounces] = useState(false);

  // 화면이 숨겨지는 동안 브라우저가 스크롤을 처음으로 되돌려도 보던 카드로 돌아오게 따로 적어 둔다
  const shown = useRef(start);
  // 버튼이나 키보드로 넘기는 중인 카드. 빠르게 여러 번 눌러도 누른 만큼 넘어간다
  const aim = useRef<number | null>(null);
  // 마지막에 보낸 요청의 번호. 늦게 온 앞 요청의 답은 버린다
  const lastRequest = useRef(0);
  const isLoading = useRef(false);
  // 다시 보일 때 이 카드들 뒤를 새로 받는다
  const reloadAfter = useRef(restoredAt === null ? null : initial.recipes);
  const visited = useRef(false);
  const openedRecipe = useRef(false);
  // 본 카드가 빠져서 보던 자리를 다시 맞춰야 하는지
  const isPlaceMoved = useRef(false);

  const lastIndex = hasMore ? cards.length : cards.length - 1;

  /** kept 뒤에 이어질 카드를 받는다. kept에 있는 레시피는 다시 오지 않고, 이제 보여 주면 안 되는 것은 kept에서도 뺀다 */
  async function load(kept: DiscoverRecipe[]) {
    lastRequest.current += 1;
    const request = lastRequest.current;
    isLoading.current = true;
    try {
      const response = await fetch("/api/recipes/discover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seen_ids: kept.map(({ recipe_id }) => recipe_id) }),
      });
      if (request !== lastRequest.current) return;
      if (response.status === 401) {
        isLoading.current = false;
        setProblem("signed_out");
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const result: DiscoverResult = await response.json();
      if (request !== lastRequest.current) return;
      const left = withoutHidden(kept, shown.current, result.hidden_ids, result.alternative_ingredients);
      if (left.cards.length < kept.length) {
        isPlaceMoved.current = true;
        aim.current = null;
        shown.current = left.index;
        setCurrent(left.index);
      }
      setCards([...left.cards, ...result.recipes]);
      setHasMore(result.has_more);
      setNeedsOnboarding(result.needs_onboarding);
      isLoading.current = false;
    } catch (error) {
      if (request !== lastRequest.current) return;
      console.error("레시피 넘겨 보기: 이어 받기 실패", error);
      isLoading.current = false;
      setProblem("failed");
    }
  }

  function retry() {
    setProblem(null);
    void load(cards);
  }

  function show(index: number, behavior: ScrollBehavior) {
    const card = scroller.current?.children[index];
    if (card instanceof HTMLElement) scroller.current?.scrollTo({ top: card.offsetTop, behavior });
  }

  function move(step: 1 | -1) {
    const next = Math.min(Math.max((aim.current ?? current) + step, 0), lastIndex);
    aim.current = next;
    setAnnounces(true);
    show(next, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth");
  }

  function onScroll() {
    const element = scroller.current;
    // 숨겨진 동안 스크롤이 처음으로 돌아가는 것은 넘긴 것이 아니다
    if (!element || element.clientHeight === 0) return;
    const middle = element.scrollTop + element.clientHeight / 2;
    const index = Array.from(element.children).findLastIndex((card) => (card as HTMLElement).offsetTop <= middle);
    if (index < 0) return;
    if (index === aim.current) aim.current = null;
    shown.current = index;
    setCurrent(index);
    if (hasMore && !isLoading.current && !problem && index >= cards.length - LOAD_AHEAD) void load(cards);
  }

  const onShow = useEffectEvent(() => {
    openedRecipe.current = false;
    show(shown.current, "instant");
    if (reloadAfter.current) void load(reloadAfter.current);
    reloadAfter.current = null;
  });

  // 상세가 아닌 곳으로 떠나면 아직 보지 않은 카드를 버리고, 돌아올 때 새로 받는다.
  // 재료 설정이나 온보딩에서 못 먹는 재료를 새로 고르면 그 재료가 든 카드가 남아 있으면 안 된다
  const onHide = useEffectEvent(() => {
    if (!visited.current || openedRecipe.current) return;
    const seen = cards.slice(0, current + 1);
    // 떠나기 전에 보낸 요청의 답도 버린다
    lastRequest.current += 1;
    reloadAfter.current = seen;
    setCards(seen);
    setHasMore(true);
    setProblem(null);
  });

  useLayoutEffect(() => {
    onShow();
    // 개발 모드에서 효과가 바로 두 번 도는 것은 떠난 것이 아니어서, 한 번 그려진 뒤부터 센다
    const frame = requestAnimationFrame(() => {
      visited.current = true;
    });
    return () => {
      cancelAnimationFrame(frame);
      onHide();
    };
  }, []);

  // 맨 끝의 불러오는 자리에서 기다리는 사이 카드가 늘면, 브라우저의 스냅이 그 자리를 따라 새 맨 끝으로 가 버린다.
  // 그러면 받은 카드를 건너뛰고 끝없이 이어 받는다. 보던 순서에 그대로 머물러 새로 온 첫 카드가 보이게 한다.
  // 불러오는 자리도 key로 새로 만들어, 스냅이 따라갈 예전 자리를 없앤다
  // 다른 카드를 보는 중이면 밀고 있던 손가락을 방해하지 않게 건드리지 않는다
  const cardCount = cards.length;
  const lastCount = useRef(cardCount);
  useLayoutEffect(() => {
    if (shown.current === lastCount.current) show(shown.current, "instant");
    lastCount.current = cardCount;
  }, [cardCount]);
  // 빠진 수와 받은 수가 같으면 카드 수가 그대로라 위에서 잡히지 않는다
  useLayoutEffect(() => {
    if (isPlaceMoved.current) show(shown.current, "instant");
    isPlaceMoved.current = false;
  }, [cards]);

  // 상세가 아닌 화면에서 저장하고 뒤로 와도 보던 카드로 돌아오게 적어 둔다.
  // 뒤로 가기는 방문 기록이 먼저 바뀌고 화면이 나중에 바뀐다. 그 사이 다른 화면의 기록에 적지 않게 멈춘다
  useLayoutEffect(() => {
    const seen = cards.slice(0, current + 1);
    const timer = setTimeout(() => saveSeenCards(seen), SAVE_DELAY_MS);
    const cancel = () => clearTimeout(timer);
    window.addEventListener("popstate", cancel);
    return () => {
      cancel();
      window.removeEventListener("popstate", cancel);
    };
  }, [cards, current]);

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    // 탭 바처럼 이 화면 밖에 초점이 있으면 건드리지 않는다
    if (event.target !== document.body && !root.current?.contains(event.target as Node)) return;
    if (event.key === "ArrowDown" || event.key === "PageDown") move(1);
    else if (event.key === "ArrowUp" || event.key === "PageUp") move(-1);
    else return;
    event.preventDefault();
  });

  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  function onOpen() {
    openedRecipe.current = true;
    saveSeenCards(cards.slice(0, current + 1));
  }

  const isEmpty = cards.length === 0 && !hasMore;
  const isAtEnd = current === cardCount;
  const endKey = `end-${cardCount}`;

  return (
    <div ref={root}>
      <DiscoverFrame
        action={
          !isEmpty && (
            <div className="flex gap-2">
              <MoveButton label="이전 레시피" disabled={current === 0} onClick={() => move(-1)}>
                <ChevronUp aria-hidden className="size-6" />
              </MoveButton>
              <MoveButton label="다음 레시피" disabled={current >= lastIndex} onClick={() => move(1)}>
                <ChevronDown aria-hidden className="size-6" />
              </MoveButton>
            </div>
          )
        }
        footer={
          needsOnboarding && (
            <div className="flex shrink-0 gap-2 border-t border-line bg-background px-5 py-2">
              <Link href={onboardingPath(recipesPath())} className={FOOTER_BUTTON}>
                내 재료로 추천받기
              </Link>
              <Link href="/my/ingredients" className={FOOTER_BUTTON}>
                못 먹는 재료 고르기
              </Link>
            </div>
          )
        }
      >
        <p aria-live="polite" className="sr-only">
          {announces && cards[current]?.title}
        </p>
        <div
          ref={scroller}
          onScroll={onScroll}
          // 손가락이나 휠로 직접 넘기기 시작하면 버튼으로 넘기던 것은 잊는다
          onPointerDown={() => (aim.current = null)}
          onWheel={() => (aim.current = null)}
          className="relative min-h-0 flex-1 snap-y snap-mandatory overflow-y-auto [overflow-anchor:none] overscroll-y-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {cards.map((recipe, index) => (
            <DiscoverCard
              key={recipe.recipe_id}
              recipe={recipe}
              isCurrent={index === current}
              preload={index >= current && index <= current + PHOTOS_AHEAD}
              onOpen={onOpen}
            />
          ))}
          {hasMore &&
            (problem === "failed" ? (
              <DiscoverNotice key={endKey} text="불러오지 못함" isCurrent={isAtEnd}>
                <Button type="button" variant="main" size="cta" className="h-11" onClick={retry}>
                  다시 시도
                </Button>
              </DiscoverNotice>
            ) : problem === "signed_out" ? (
              <DiscoverNotice key={endKey} text="로그인 필요" isCurrent={isAtEnd}>
                <Link
                  href={`/login?${new URLSearchParams({ next: "/discover" })}`}
                  className={cn(buttonVariants({ variant: "main", size: "cta" }), "h-11")}
                >
                  로그인
                </Link>
              </DiscoverNotice>
            ) : (
              <DiscoverCardSkeleton key={endKey} isCurrent={isAtEnd} />
            ))}
          {isEmpty && (
            // 못 먹는 재료를 아주 많이 골랐을 때만 나온다
            <DiscoverNotice text="맞는 레시피 없음">
              <Link href="/my/ingredients" className={cn(buttonVariants({ variant: "main", size: "cta" }), "h-11")}>
                재료 설정
              </Link>
            </DiscoverNotice>
          )}
        </div>
      </DiscoverFrame>
    </div>
  );
}

// 폭 320 화면에서도 두 버튼이 한 줄에 들어가게 글자가 넘치면 줄을 바꾼다
const FOOTER_BUTTON = cn(
  buttonVariants({ variant: "sub", size: "cta" }),
  "h-auto min-h-11 min-w-0 flex-1 shrink px-1 text-center break-keep whitespace-normal",
);

// 끝에서 더 넘길 수 없을 때 disabled를 쓰면 키보드 초점이 사라져서, 초점은 두고 눌러도 움직이지 않게만 한다
function MoveButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-disabled={disabled}
      onClick={disabled ? undefined : onClick}
      className="flex size-11 items-center justify-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-muted aria-disabled:text-ink/30 aria-disabled:active:bg-transparent"
    >
      {children}
    </button>
  );
}
