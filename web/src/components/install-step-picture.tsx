import type { ReactNode } from "react";
import Image from "next/image";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Copy,
  createLucideIcon,
  Ellipsis,
  EllipsisVertical,
  Menu,
  Pointer,
  RotateCw,
  Share,
  SquarePlus,
  type LucideIcon,
} from "lucide-react";
import { cn } from "cn";
import { APP_SHORT_NAME } from "@/lib/app-info";
import type { InstallStep, InstallStepIcon } from "@/lib/install-guide";

// 홈 화면 추가 안내에서 누를 곳을 보여 주는 작은 그림 (NOTI-6).
// 브라우저 화면을 단순하게 그리고, 누를 버튼만 진한 테두리와 손가락으로 표시한다.
// 아이폰 Safari의 아래 막대와 공유 목록은 애플 설명서(주소는 install-guide.ts)의 사진을 따랐다.

// 아이폰 Safari의 메뉴 버튼은 마지막 줄만 짧다. lucide에 같은 모양이 없어서 같은 굵기로 그린다
const PageMenu = createLucideIcon("page-menu", [
  ["path", { d: "M4 5h16", key: "1" }],
  ["path", { d: "M4 12h16", key: "2" }],
  ["path", { d: "M4 19h10", key: "3" }],
]);

export const STEP_ICONS: Record<InstallStepIcon, LucideIcon> = {
  "page-menu": PageMenu,
  more: Ellipsis,
  share: Share,
  add: SquarePlus,
  "browser-menu": EllipsisVertical,
  "samsung-menu": Menu,
};

export function StepPicture({ step }: { step: InstallStep }) {
  return (
    <div
      aria-hidden
      className="relative flex h-22 w-37 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground"
    >
      {draw(step)}
    </div>
  );
}

function draw({ picture, icon, name }: InstallStep) {
  const Icon = icon && STEP_ICONS[icon];
  const button = (
    <Target className="-m-0.5 size-6.5 shrink-0 justify-center rounded-full">{Icon && <Icon className="size-4" />}</Target>
  );
  const row = (
    <Target className="min-h-7 gap-2 rounded-md px-1.5">
      {Icon && <Icon className="size-4 shrink-0" />}
      <span className="py-0.5 text-xs leading-tight font-semibold break-keep">{name}</span>
    </Target>
  );
  const confirm = <Target className="rounded-md px-2.5 py-0.5 text-xs font-semibold">{name}</Target>;

  switch (picture) {
    case "safari-menu":
      return (
        <PhoneBottom>
          <Round icon={ChevronLeft} />
          <AddressBar start={button} end={<RotateCw className="size-2.5 shrink-0" />} />
          <Round icon={Copy} />
        </PhoneBottom>
      );
    case "safari-more":
      return (
        <PhoneBottom>
          <Round icon={ChevronLeft} />
          <AddressBar end={<RotateCw className="size-2.5 shrink-0" />} />
          {button}
        </PhoneBottom>
      );
    case "bottom-center":
      return (
        <PhoneBottom>
          <ChevronLeft className="size-3.5" />
          <ChevronRight className="size-3.5" />
          {button}
          <BookOpen className="size-3.5" />
          <Copy className="size-3.5" />
        </PhoneBottom>
      );
    case "bottom-end":
      return (
        <PhoneBottom>
          <ChevronLeft className="size-3.5" />
          <ChevronRight className="size-3.5" />
          <BookOpen className="size-3.5" />
          <Copy className="size-3.5" />
          {button}
        </PhoneBottom>
      );
    case "top-inside":
      return (
        <PhoneTop>
          <AddressBar end={button} />
        </PhoneTop>
      );
    case "top-outside":
      return (
        <PhoneTop>
          <AddressBar />
          {button}
        </PhoneTop>
      );
    case "list-first":
      return (
        <Panel className="p-1">
          {row}
          <EmptyRow className="w-14" />
          <EmptyRow className="w-10" />
        </Panel>
      );
    case "list-last":
      return (
        <Panel className="p-1">
          <EmptyRow className="w-12" />
          <EmptyRow className="w-15" />
          {row}
        </Panel>
      );
    case "confirm-top":
      return (
        <Panel className="gap-2 p-2">
          <div className="flex items-center justify-between">
            <Line className="w-5" />
            {confirm}
          </div>
          <AppName />
        </Panel>
      );
    case "confirm-bottom":
      return (
        <Panel className="gap-2 p-2">
          <AppName />
          <div className="flex items-center justify-end gap-4">
            <Line className="w-5" />
            {confirm}
          </div>
        </Panel>
      );
    case "button":
      return button;
  }
}

/** 누를 버튼 */
function Target({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span className={cn("relative flex items-center border-2 border-foreground bg-background text-foreground", className)}>
      {children}
      <Pointer className="absolute -right-3 -bottom-3.5 size-5 fill-background" />
    </span>
  );
}

/** 글자가 있는 자리 */
function Line({ className }: { className?: string }) {
  return <span className={cn("h-1.5 rounded-full bg-border", className)} />;
}

function PageLines() {
  return (
    <div className="flex flex-col gap-1.5 px-3 py-2.5">
      <Line className="w-22" />
      <Line className="w-16" />
    </div>
  );
}

function PhoneTop({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-x-2 top-2.5 bottom-0 rounded-t-2xl border-2 border-b-0 border-muted-foreground/40 bg-background">
      <div className="flex items-center gap-2.5 px-2.5 pt-3">{children}</div>
      <PageLines />
    </div>
  );
}

function PhoneBottom({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-x-2 top-0 bottom-2.5 flex flex-col justify-between rounded-b-2xl border-2 border-t-0 border-muted-foreground/40 bg-background">
      <PageLines />
      <div className="flex items-center justify-between gap-1 px-2 pb-3">{children}</div>
    </div>
  );
}

function AddressBar({ start, end }: { start?: ReactNode; end?: ReactNode }) {
  return (
    <span className="flex h-6 min-w-0 flex-1 items-center justify-between gap-1 rounded-full border px-1">
      {start}
      <Line className="ml-1 min-w-0 flex-1" />
      {end}
    </span>
  );
}

function Round({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className="flex size-5 shrink-0 items-center justify-center rounded-full border">
      <Icon className="size-3" />
    </span>
  );
}

/** 브라우저에서 열린 목록이나 확인 화면 */
function Panel({ className, children }: { className: string; children: ReactNode }) {
  return <div className={cn("flex w-33 flex-col rounded-lg border bg-background", className)}>{children}</div>;
}

function EmptyRow({ className }: { className: string }) {
  return (
    <span className="flex h-5 items-center gap-2 px-2">
      <span className="size-3.5 rounded-sm bg-border" />
      <Line className={className} />
    </span>
  );
}

function AppName() {
  return (
    <span className="flex items-center gap-2 text-xs font-semibold text-foreground">
      <Image src="/icons/icon-192.png" alt="" width={28} height={28} className="rounded-md" />
      {APP_SHORT_NAME}
    </span>
  );
}
