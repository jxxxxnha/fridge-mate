"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { Switch } from "@/components/ui/switch";
import { APP_SHORT_NAME } from "@/lib/app-info";
import { isAndroid, isInstalledApp, isIos } from "@/lib/device";
import {
  formatNotifyDaysBefore,
  formatNotifyHour,
  NOTIFY_DAYS_BEFORE,
  NOTIFY_HOURS,
} from "@/lib/notification-settings";
import {
  getPushState,
  getTurnOnNotice,
  hasOtherDevices,
  onPushTurnedOn,
  turnOffPush,
  turnOnPush,
  type PushState,
} from "@/lib/push/browser";
import { saveNotifyDaysBefore, saveNotifyHour, type SaveResult } from "./actions";

const HOUR_OPTIONS = NOTIFY_HOURS.map((value) => ({ value, label: formatNotifyHour(value) }));
const DAYS_OPTIONS = NOTIFY_DAYS_BEFORE.map((value) => ({ value, label: formatNotifyDaysBefore(value) }));

// 스위치는 이 기기에 알림이 오는지를 보여 준다. 다른 기기도 켜져 있으면 끌 때 그 기기도 끌지 묻는다.
// 시간과 시작 일수는 계정에 하나라서, 이 기기가 꺼져 있어도 다른 기기가 켜져 있으면 보여 준다.
export function NotificationSettings({ hour, daysBefore }: { hour: number; daysBefore: number }) {
  const hintId = useId();
  /** 이 기기의 상태. 브라우저만 알아서 화면이 뜬 뒤에 읽는다. 읽기 전에는 null */
  const [state, setState] = useState<PushState | null>(null);
  /** 알림을 켠 다른 기기가 있는지. 이 기기가 꺼져 있을 때만 화면에 쓴다 */
  const [others, setOthers] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  /** 다른 기기도 끌지 묻는 창 */
  const [asking, setAsking] = useState(false);
  // 켜거나 끄는 중에 읽어 둔 옛 상태로 화면을 덮어쓰지 않게 가른다
  const busy = useRef(false);
  const latestRead = useRef(0);
  /** 이 화면이 지금 보이는지 */
  const shown = useRef(false);

  useEffect(() => {
    shown.current = true;
    async function read() {
      if (busy.current) return;
      const current = ++latestRead.current;
      const next = await getPushState();
      // 확인하지 못하면 없는 것으로 본다. 스위치는 그대로 쓸 수 있다
      const found =
        next === "off" &&
        (await hasOtherDevices().catch((error) => {
          console.error("알림 설정: 다른 기기 확인 실패", error);
          return false;
        }));
      if (current !== latestRead.current) return;
      setState(next);
      setOthers(found);
    }
    // 휴대폰 설정에서 차단을 풀고 돌아오면 새로고침하지 않아도 바로 바뀐다
    function readWhenVisible() {
      if (document.visibilityState === "visible") void read();
    }
    void read();
    document.addEventListener("visibilitychange", readWhenVisible);
    // 실패로 알린 켜기가 뒤늦게 성공했거나 다른 탭에서 켰을 때
    const stopListening = onPushTurnedOn(() => {
      if (busy.current) return;
      setFailure(null);
      void read();
    });
    return () => {
      stopListening();
      document.removeEventListener("visibilitychange", readWhenVisible);
      shown.current = false;
      // 다른 화면으로 가도 Next.js가 이 화면을 숨겨 두고 상태를 남긴다 (Activity). 돌아왔을 때 창과 오류가 남지 않게 한다
      setAsking(false);
      setFailure(null);
    };
  }, []);

  /** 켜기와 끄기를 하나씩 처리한다. work가 돌려준 글자가 실패 이유다 */
  async function run(work: () => Promise<string | null>) {
    if (busy.current) return;
    busy.current = true;
    latestRead.current++;
    setPending(true);
    setFailure(null);
    // 휴대폰의 허용 창은 누름 처리 안에서 바로 불러야 떠서, work 앞에서 기다리지 않는다
    setFailure(await work());
    setPending(false);
    busy.current = false;
  }

  function turnOn() {
    return run(async () => {
      const result = await turnOnPush();
      // 켜지 못했으면 꺼진 채로 둔다. 다시 누를 수 있다
      if (result === "on") setState("on");
      if (result === "denied") setState("blocked");
      // 기다리는 사이 다른 화면으로 나갔으면 돌아왔을 때 까닭이 남아 있지 않게 한다
      return shown.current ? getTurnOnNotice(result) : null;
    });
  }

  /** 스위치를 끔. 다른 기기도 켜져 있으면 먼저 묻고, 없으면 바로 끈다 */
  function askOrTurnOff() {
    return run(async () => {
      try {
        const found = await hasOtherDevices();
        // 확인하는 사이 다른 화면으로 나갔으면 묻지도 끄지도 않는다
        if (!shown.current) return null;
        setOthers(found);
        if (found) {
          setAsking(true);
          return null;
        }
      } catch (error) {
        console.error("알림 설정: 다른 기기 확인 실패", error);
        return "알림 끄기 실패";
      }
      return finishTurnOff(false);
    });
  }

  async function finishTurnOff(allDevices: boolean): Promise<string | null> {
    if (!(await turnOffPush({ allDevices }))) return "알림 끄기 실패";
    setState("off");
    if (allDevices) setOthers(false);
    setAsking(false);
    return null;
  }

  const canSwitch = state === "on" || state === "off";
  const onElsewhere = state === "off" && others;
  const hint = onElsewhere ? "다른 기기에 켜져 있음" : getHint(state);

  return (
    <div className="flex flex-col pt-2">
      {/* 줄 전체를 눌러도 스위치가 바뀐다 */}
      <label
        className={
          canSwitch && !pending
            ? "flex h-12 items-center justify-between gap-4 px-4 active:bg-muted"
            : "flex h-12 items-center justify-between gap-4 px-4"
        }
      >
        소비기한 알림
        {/* 상태를 읽기 전에는 자리만 비워 둔다. 꺼짐으로 보였다가 켜짐으로 바뀌지 않게 한다 */}
        {state !== null && (
          <Switch
            checked={state === "on"}
            onCheckedChange={(checked) => void (checked ? turnOn() : askOrTurnOff())}
            disabled={!canSwitch || pending}
            aria-describedby={hint ? hintId : undefined}
          />
        )}
      </label>

      {hint && (
        <p id={hintId} className="px-4 pb-2 text-base text-muted-foreground">
          {hint}
        </p>
      )}
      {state === "needs-install" && (
        <Link href="/my/install" className="flex h-12 items-center justify-between gap-4 px-4 active:bg-muted">
          홈 화면 추가 방법
          <ChevronRight aria-hidden className="size-5 shrink-0 text-muted-foreground" />
        </Link>
      )}
      {failure && !asking && (
        <p role="alert" className="px-4 pb-2 text-base break-keep text-destructive">
          {failure}
        </p>
      )}

      {/* 껐다 켜도 고른 값이 남게, 지우지 않고 숨긴다 */}
      <div hidden={state !== "on" && !onElsewhere}>
        <SettingSelect label="알림 시간" saved={hour} options={HOUR_OPTIONS} save={saveNotifyHour} />
        <SettingSelect
          label="알림 시작"
          saved={daysBefore}
          options={DAYS_OPTIONS}
          save={saveNotifyDaysBefore}
        />
      </div>

      <Drawer open={asking} onOpenChange={setAsking}>
        <DrawerContent className="mx-auto max-w-[480px] pb-[env(safe-area-inset-bottom)]">
          <div className="flex flex-col gap-5 p-4">
            <div className="flex flex-col gap-1">
              <DrawerTitle className="text-lg font-semibold">알림 끄기</DrawerTitle>
              <DrawerDescription className="text-base">다른 기기에도 켜져 있음</DrawerDescription>
            </div>
            <div className="flex flex-col gap-2">
              {failure && (
                <p role="alert" className="text-base text-destructive">
                  {failure}
                </p>
              )}
              <Button
                type="button"
                onClick={() => run(() => finishTurnOff(false))}
                disabled={pending}
                className="h-12 text-base"
              >
                이 기기만 끄기
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => run(() => finishTurnOff(true))}
                disabled={pending}
                className="h-12 text-base"
              >
                모든 기기 끄기
              </Button>
            </div>
          </div>
        </DrawerContent>
      </Drawer>
    </div>
  );
}

/** 스위치를 쓸 수 없는 이유와 바꾸는 곳. 쓸 수 있으면 null */
function getHint(state: PushState | null): string | null {
  switch (state) {
    case "blocked":
      // 홈 화면에 추가한 앱은 휴대폰 설정의 앱 목록에 있고, 브라우저 탭은 그 브라우저의 사이트 설정에 있다
      return isInstalledApp() && (isIos() || isAndroid())
        ? `차단됨 · 설정 > 알림 > ${APP_SHORT_NAME}`
        : "차단됨 · 브라우저의 사이트 설정";
    case "needs-install":
      return "홈 화면에 추가한 앱에서만 가능";
    case "unsupported":
      return "이 브라우저에서 사용 불가";
    default:
      return null;
  }
}

// 고르면 바로 저장하는 한 줄. 줄 전체를 덮은 투명한 select가 눌려서 휴대폰의 기본 고르기 창이 뜬다.
function SettingSelect({
  label,
  saved,
  options,
  save,
}: {
  label: string;
  saved: number;
  options: { value: number; label: string }[];
  save: (value: number) => Promise<SaveResult>;
}) {
  const errorId = useId();
  const [value, setValue] = useState(saved);
  const [error, setError] = useState<Extract<SaveResult, { status: "error" }> | null>(null);
  /** 마지막으로 저장에 성공한 값. 실패하면 이 값으로 돌아간다 */
  const lastSaved = useRef(saved);
  const latestSave = useRef(0);

  async function change(next: number) {
    const current = ++latestSave.current;
    setValue(next);
    setError(null);
    let result: SaveResult;
    try {
      result = await save(next);
    } catch (cause) {
      // 서버에 닿지 못함 (인터넷 끊김 등)
      console.error("알림 설정: 저장 요청 실패", cause);
      result = { status: "error", message: "저장 실패" };
    }
    if (result.status === "saved") {
      lastSaved.current = next;
    } else if (current === latestSave.current) {
      // 그 사이 다른 값을 또 골랐으면 그쪽 결과를 따른다
      setValue(lastSaved.current);
      setError(result);
    }
  }

  return (
    <div>
      <div className="relative flex h-12 items-center justify-between gap-4 px-4 active:bg-muted has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-focus-visible:ring-inset">
        <span aria-hidden>{label}</span>
        <span aria-hidden className="flex items-center gap-1 tabular-nums">
          {options.find((option) => option.value === value)?.label}
          <ChevronDown className="size-5 text-muted-foreground" />
        </span>
        <select
          aria-label={label}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          value={value}
          onChange={(event) => void change(Number(event.target.value))}
          className="absolute inset-0 size-full cursor-pointer appearance-none bg-background text-base text-foreground opacity-0"
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
      {error && (
        <div className="flex items-center justify-between gap-3 px-4 pb-2">
          <p id={errorId} role="alert" className="text-base text-destructive">
            {error.message}
          </p>
          {error.needsLogin && (
            <Link
              href={`/login?${new URLSearchParams({ next: "/my/notifications" })}`}
              className="flex h-11 shrink-0 items-center rounded-lg border border-border px-4 text-base active:bg-muted"
            >
              로그인
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
