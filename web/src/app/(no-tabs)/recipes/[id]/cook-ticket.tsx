"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { X } from "lucide-react";
import { cn } from "cn";
import { getIngredientPhoto } from "@/components/ingredient/ingredient-photos";
import type { CookTicket } from "@/lib/cook-ticket";

/** 티켓을 닫으면 가는 곳. 재료가 빠진 냉장고를 바로 본다 */
const AFTER_TICKET = "/fridge/list";
/** 티켓이 뜬 직후의 바깥 누름은 무시한다. [완료]를 여러 번 누르다 티켓을 못 보고 지나가지 않게 한다 */
const IGNORE_OUTSIDE_MS = 500;

// 절취선 양옆의 반원 홈. 위쪽 조각은 아래 모서리를, 아래쪽 조각은 위 모서리를 파낸다.
// 조각마다 파내서, 이름이 길거나 재료가 많아 티켓이 길어져도 홈이 늘 절취선에 있다.
// 두 조각은 1px 겹친다. 맞닿게만 두면 높이가 소수일 때 틈으로 뒤가 비쳐 가는 줄이 보인다.
// 겹친 만큼 아래쪽 조각의 원 중심을 1px 내려서 두 반원이 한 원이 된다
const notch = (centerY: string) => {
  const circles = ["left", "right"]
    .map((side) => `radial-gradient(circle at ${side} ${centerY}, transparent 11px, #000 11.5px)`)
    .join(", ");
  return { maskImage: circles, maskComposite: "intersect", WebkitMaskImage: circles, WebkitMaskComposite: "source-in" };
};
const NOTCH_BOTTOM = notch("100%");
const NOTCH_TOP = notch("1px");

// 바코드는 모양뿐이다 (읽히는 값이 없다). [막대 폭, 다음 막대까지 간격], 시안 그대로
const BARS = [
  [2, 1], [1, 2], [3, 1], [1, 1], [2, 2], [1, 1], [3, 2], [1, 1], [2, 1], [1, 2], [2, 1],
  [3, 1], [1, 2], [2, 1], [1, 1], [3, 2], [1, 1], [2, 1], [1, 2], [2, 1], [1, 1], [3, 0],
] as const;
const BARCODE = BARS.reduce(
  ({ path, x }, [width, gap]) => ({ path: `${path}M${x} 0h${width}v30h-${width}z`, x: x + width + gap }),
  { path: "", x: 0 },
);

/**
 * 요리 완료를 저장한 뒤에 뜨는 냉털 티켓 (시안 09-1). ticket이 새로 들어올 때마다 한 번 뜬다.
 * X, 티켓 바깥, Esc, 뒤로 가기(버튼과 화면 밀기) 모두 냉장고 목록으로 간다.
 * ticket이 없을 때도 늘 그려 둔다. 티켓과 함께 처음 그리면 개발 모드에서 효과가 두 번 돌아 바로 닫힌다
 */
export function CookTicketDialog({ ticket }: { ticket: CookTicket | null }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const shown = useRef<CookTicket | null>(null);
  const openedAt = useRef(0);
  // 나가는 중이거나 화면이 숨겨지는 중. 이때 생기는 닫힘으로 또 이동하지 않는다
  const leaving = useRef(false);

  // 티켓은 다음 화면이 뜰 때까지 그대로 둔다. 먼저 닫으면 레시피 화면이 잠깐 보인다
  const leave = () => {
    if (leaving.current) return;
    leaving.current = true;
    // 아래에서 겹쳐 둔 기록을 목록으로 바꾼다. 목록에서 뒤로 한 번이면 레시피다
    router.replace(AFTER_TICKET);
  };
  // 겹쳐 둔 기록이 뒤로 가기로 빠졌다. X를 누른 직후여도 Next.js가 그 이동을 버리므로 다시 보낸다
  const handleBack = useEffectEvent(() => {
    leaving.current = true;
    router.push(AFTER_TICKET);
  });

  useEffect(() => {
    const element = dialog.current;
    // 다른 화면에 다녀와도 Next.js가 이 화면의 상태를 남겨 둔다 (Activity). 이미 본 티켓은 다시 띄우지 않는다
    if (!element || !ticket || shown.current === ticket) return;
    shown.current = ticket;
    leaving.current = false;
    element.showModal();
    openedAt.current = performance.now();
    // 처음 초점은 레시피 이름에 둔다. 그냥 두면 X로 가서, 누르지 않은 X에 초점 테두리가 보이고 화면 읽기도 "닫기"부터 읽는다
    element.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
    router.prefetch(AFTER_TICKET);
    // 아이폰의 화면 밀기와 브라우저의 뒤로 가기는 막을 수 없고 창도 닫지 않는다. 그래서 같은 화면을 기록에 한 장 겹쳐 둔다.
    // 뒤로 가면 겹친 한 장만 빠지고, 그때 냉장고 목록으로 보낸다. 주소와 Next.js 값(__NA 등)은 그대로 둔다
    window.history.pushState(window.history.state, "");
    window.addEventListener("popstate", handleBack);
    return () => {
      window.removeEventListener("popstate", handleBack);
      leaving.current = true;
      element.close();
    };
  }, [ticket, router]);

  return (
    <dialog
      ref={dialog}
      data-cook-ticket
      aria-labelledby="cook-ticket-title"
      // Esc와 안드로이드의 뒤로 가기. 브라우저가 창을 먼저 닫지 않게 한다. 막지 못하고 닫히면 onClose가 받는다
      onCancel={(event) => {
        event.preventDefault();
        leave();
      }}
      onClose={leave}
      className="m-0 h-dvh max-h-none w-full max-w-none overflow-y-auto overscroll-contain bg-transparent text-door-ink backdrop:bg-ticket-dim"
    >
      {ticket && (
        <div
          onClick={(event) => {
            if (event.target !== event.currentTarget) return;
            if (performance.now() - openedAt.current > IGNORE_OUTSIDE_MS) leave();
          }}
          className="relative flex min-h-full items-center justify-center px-7 pt-[calc(env(safe-area-inset-top)+88px)] pb-[calc(env(safe-area-inset-bottom)+88px)]"
        >
          <Ticket ticket={ticket} />
          <button
            type="button"
            aria-label="닫기"
            onClick={leave}
            className="absolute top-[calc(env(safe-area-inset-top)+36px)] right-3 flex size-11 items-center justify-center rounded-full text-white active:bg-white/20"
          >
            <X className="size-6.5" />
          </button>
        </div>
      )}
    </dialog>
  );
}

function Ticket({ ticket }: { ticket: CookTicket }) {
  const info = [
    { label: "날짜", value: ticket.date },
    { label: "완료 시각", value: ticket.time },
    ...(ticket.servings === null ? [] : [{ label: "조리량", value: `${ticket.servings}인분` }]),
  ];
  return (
    <div className="w-full max-w-[302px] drop-shadow-ticket">
      <div className="overflow-hidden rounded-t-sm bg-ticket" style={NOTCH_BOTTOM}>
        <TicketTop key={ticket.imageUrl} imageUrl={ticket.imageUrl} usedUp={ticket.usedUp} />
        <div className="px-4.5 pt-3.5 pb-2.5">
          <p className="text-xs font-bold text-scene-initial">요리 완료</p>
          <h2
            id="cook-ticket-title"
            tabIndex={-1}
            className="text-2xl leading-[1.2] font-extrabold break-keep wrap-anywhere outline-none"
          >
            {ticket.title}
          </h2>
          <dl className="mt-2.5 flex gap-8.5 whitespace-nowrap">
            {info.map((item) => (
              <div key={item.label}>
                <dt className="text-[10px] tracking-[0.06em] text-door-ink-sub">{item.label}</dt>
                <dd className="text-[13px] font-bold tabular-nums">{item.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
      <div className="-mt-px rounded-b-sm bg-ticket pb-4" style={NOTCH_TOP}>
        <div className="mx-4 border-t-2 border-dashed border-ticket-line" />
        <div className="px-4.5 pt-3">
          {ticket.ingredients.length > 0 && (
            <>
              <h3 className="text-[11px] tracking-[0.06em] text-door-ink-sub">쓴 재료</h3>
              <ul className="mt-2 mb-3 flex flex-wrap gap-x-1.5 gap-y-2">
                {ticket.ingredients.map((item) => <UsedIngredient key={item.id} {...item} />)}
              </ul>
            </>
          )}
          <div className="flex items-end justify-between gap-2">
            <p className="font-hand text-[17px] leading-snug text-door-hand">
              이번 달 {ticket.monthCount === 1 ? "첫 번째" : `${ticket.monthCount}번째`} 요리!
            </p>
            <div aria-hidden="true" className="flex shrink-0 flex-col items-center gap-0.5">
              <svg width={BARCODE.x} height="30" viewBox={`0 0 ${BARCODE.x} 30`} shapeRendering="crispEdges">
                <path d={BARCODE.path} fill="currentColor" />
              </svg>
              <span className="text-[8px] tracking-[0.2em] text-door-ink-sub tabular-nums">{ticket.number}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// 사진과 그 위의 꼬리표 두 개. 사진이 없거나 못 받으면 꼬리표 줄만 남긴다
function TicketTop({ imageUrl, usedUp }: { imageUrl: string | null; usedUp: number }) {
  const [failed, setFailed] = useState(false);
  const photo = failed ? null : imageUrl;
  return (
    <div className={cn("relative flex items-start justify-between p-3", photo ? "h-[150px]" : "pb-0")}>
      {photo && (
        <Image
          src={photo}
          alt=""
          fill
          unoptimized
          sizes="302px"
          onError={() => setFailed(true)}
          className="object-cover"
        />
      )}
      <span className="relative rounded-sm bg-ticket-label px-2 py-1 text-[10px] font-bold tracking-[0.08em] text-white">
        냉털 티켓
      </span>
      {usedUp > 0 && (
        <span className="relative rounded-sm bg-ticket-badge px-2 py-1 text-[11px] font-extrabold text-white tabular-nums">
          냉털 성공 +{usedUp}
        </span>
      )}
    </div>
  );
}

function UsedIngredient({ name, expiring }: { name: string; expiring: boolean }) {
  const photo = getIngredientPhoto(name);
  return (
    <li className="flex w-13 flex-col items-center gap-0.5">
      <span className="relative flex size-10 items-center justify-center rounded-sm bg-ticket-tint">
        {photo ? (
          <Image src={photo} alt="" width={32} height={32} unoptimized className="size-8 object-contain" />
        ) : (
          <span aria-hidden="true" className="text-base font-bold text-scene-initial">{Array.from(name)[0]}</span>
        )}
        {expiring && (
          <span className="absolute -top-1.5 -right-2 rounded-sm bg-door-warn px-1 py-px text-[9px] font-bold text-white">
            임박
          </span>
        )}
      </span>
      {/* 여섯 글자부터 두 줄이 된다 (모짜렐라치즈). 마지막 한 글자만 떨어지지 않게 고르게 나눈다 */}
      <span className="w-full text-center text-[11px] leading-tight text-balance wrap-anywhere text-door-ink-sub">
        {name}
      </span>
    </li>
  );
}
