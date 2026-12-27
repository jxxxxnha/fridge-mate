import type { CSSProperties, ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { cn } from "cn";
import { getIngredientPhoto } from "@/components/ingredient/ingredient-photos";
import { formatDaysLeft } from "@/lib/expiry";
import type { PlacedItem } from "@/lib/fridge-layout";
import { GroupSheet } from "./group-sheet";
import { ss, sx, sy } from "./scene-units";

// 냉장고 안과 실온 칸 장면(scene-items.tsx)에 놓는 재료 하나와 칸 이름

/** 칸 이름 "냉동 N" "냉장 N" "실온 N". 화면이 짧아 장면이 줄어도 12px보다 작아지지 않는다. 길쭉한 화면에서 그림 양옆이 잘려도 왼쪽에서 16px은 띄운다 */
export function ZoneLabel({ top, children }: { top: number; children: ReactNode }) {
  return (
    <p
      className="absolute font-bold tracking-[0.04em]"
      style={{ left: `max(16px, ${sx(20)})`, top: sy(top), fontSize: `max(12px, ${ss(12)})` }}
    >
      {children}
    </p>
  );
}

/** 남은 날 꼬리표와 털기 뒤 "먼저 쓰기" 꼬리표의 모양. 바탕색은 따로 준다: 지남은 회색, 오늘까지와 1~3일 남음은 주황 */
const TAG_CLASS =
  "absolute -bottom-2.5 left-1/2 -translate-x-1/2 rounded-sm px-[7px] py-0.5 text-[11px] font-bold whitespace-nowrap text-white";

type SceneItemProps = {
  item: PlacedItem;
  /** "YYYY-MM-DD". 묶음 목록 창의 남은 날을 장면과 같은 날로 센다 */
  today: string;
  /** 장 안의 순서. 털기 창을 닫으면 이 순서로 70ms씩 늦게 제자리에 튀어나온다 (시안) */
  order: number;
  /** 털기 때 떨어지기 시작하는 시간(ms). 털기는 첫 장만 움직여서 다른 장은 0이다 */
  pourDelay: number;
  /** 방금 등록한 재료면 그 장의 새 재료 중 몇 번째인지. 이 순서로 70ms씩 늦게 튀어나온다 */
  newOrder: number | null;
};

// 아이콘 하나는 같은 곳의 같은 재료 묶음을 모은 것이다 (fridge-layout.ts의 groupRows). 묶음이 하나면 누르면 바로 재료 상세로 가고,
// 둘 이상이면 묶음 목록 창(group-sheet.tsx)이 올라온다.
// 아이콘은 3겹이다: Link나 창 버튼(가로 이동) > fm-y(세로 이동, 튀어나옴) > fm-r(회전, 크기) > fm-pic(놓인 기울기).
// 움직임은 globals.css의 fm-*가 맡는다. 여기서는 칸마다 다른 털기 값만 넣는다
export function SceneItem({ item, today, order, pourDelay, newOrder }: SceneItemProps) {
  const photo = getIngredientPhoto(item.name);
  // 임박과 지남만 꼬리표를 단다. 소비기한이 가장 가까운 묶음의 남은 날이고, 글자는 냉장고 목록과 같다
  const tag = item.urgent ? formatDaysLeft(item.daysLeft) : null;
  const tagColor = item.expired ? "bg-expired" : "bg-door-warn";
  const label = [item.name, item.kinds > 1 && `소비기한 ${item.kinds}가지`, tag].filter(Boolean).join(", ");
  // 흔들림, 털기 뒤의 빛과 "먼저 쓰기"는 0~3일 남은 재료만이다.
  // 지난 재료는 먹으라는 뜻으로 읽히지 않게 꼬리표만 달고, 털기 때는 다른 재료처럼 흐려진다 (홈 메모와 같다)
  const useFirst = item.urgent && !item.expired;
  const { slot } = item;

  const className = cn(
    "fm-item absolute after:absolute after:-inset-1 active:opacity-70",
    useFirst && "fm-urgent",
    newOrder !== null && "fm-new",
  );
  const style = {
    // 칸 가운데에 맞춘다. 화면이 짧아 세로만 줄면 그림 크기(--sv)와 가로 자리(--su)의 비율이 달라진다
    left: `calc(${sx(slot.cx)} - ${ss(item.size / 2)})`,
    top: sy(item.y),
    width: ss(item.size),
    height: ss(item.size),
    zIndex: slot.z,
    // 털기 때 떨어질 자리와 모양 (시안 fridge-layout.js와 같은 값). 가로는 --su, 세로는 --sv로 잰다
    "--tx": `calc(var(--su) * ${slot.tx})`,
    "--ty": ss(slot.ty),
    "--hop": ss(slot.hop),
    "--sp": `${slot.spin}deg`,
    "--sc": slot.sc,
    "--du": `${slot.du}ms`,
    "--dl": `${pourDelay}ms`,
    "--pd": `${order * 70}ms`,
    ...(newOrder !== null && { "--nd": `${newOrder * 70}ms` }),
  } as CSSProperties;

  const picture = (
    <span className="fm-y">
      <span className="fm-r">
        {/* 사진만 기울여 놓는다. 그림 없는 원은 똑바로 둔다 (시안) */}
        <span className="fm-pic" style={{ "--r": `${photo ? item.rotate : 0}deg` } as CSSProperties}>
          {photo ? (
            <>
              {/* 털기 뒤 "먼저 쓰기" 재료 뒤에서 켜지는 주황 빛 */}
              {useFirst && <PhotoImage src={photo} className="fm-glow drop-shadow-glow" />}
              <PhotoImage src={photo} className="drop-shadow-item" />
            </>
          ) : (
            <>
              {useFirst && <span className="fm-glow absolute inset-0 rounded-full shadow-glow" />}
              {/* 사진이 없는 재료는 연두 원에 이름 첫 글자 (시안의 우유) */}
              <span
                className="absolute inset-0 flex items-center justify-center rounded-full bg-main-tint font-extrabold text-scene-initial shadow-item"
                style={{ fontSize: ss(22) }}
              >
                {Array.from(item.name)[0]}
              </span>
            </>
          )}
        </span>
      </span>
      {/* 꼬리표는 재료를 따라 떨어지지만 돌지는 않는다 (시안). 털기 뒤에는 "먼저 쓰기"로 바뀐다 */}
      {tag && (
        <>
          <span className={cn("fm-tag", TAG_CLASS, tagColor)}>{tag}</span>
          {useFirst && (
            <span aria-hidden className={cn("fm-tag fm-tag-first", TAG_CLASS, "bg-door-warn")}>
              먼저 쓰기
            </span>
          )}
        </>
      )}
      {/* 소비기한이 2가지 이상이면 오른쪽 위에 가짓수 (시안 02-2). 꼬리표처럼 줄이지 않고, 털기 동안 숨는다 (fm-tag) */}
      {item.kinds > 1 && (
        <span
          aria-hidden
          className="fm-tag absolute -top-1.5 -right-1.5 flex size-5.5 items-center justify-center rounded-full bg-scene-initial text-xs font-semibold text-white tabular-nums shadow-[0_0_0_2px_#ffffff]"
        >
          {item.kinds}
        </span>
      )}
    </span>
  );

  if (item.batches.length > 1) {
    return (
      <GroupSheet
        name={item.name}
        photo={photo}
        expired={item.expired}
        kinds={item.kinds}
        batches={item.batches.map(({ id, expiresAt, quantity, unit, noExpiry }) => ({ id, expiresAt, quantity, unit, noExpiry }))}
        today={today}
        className={className}
        style={style}
        label={label}
      >
        {picture}
      </GroupSheet>
    );
  }
  return (
    <Link href={`/fridge/${item.id}`} aria-label={label} className={className} style={style}>
      {picture}
    </Link>
  );
}

function PhotoImage({ src, className }: { src: string; className: string }) {
  return (
    <Image
      src={src}
      alt=""
      width={132}
      height={132}
      // 이미 작게 줄여 둔 파일이라 서버에서 다시 줄이지 않는다
      unoptimized
      className={cn("absolute inset-0 size-full object-contain", className)}
    />
  );
}
