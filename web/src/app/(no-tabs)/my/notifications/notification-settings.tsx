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
  MEAL_HOURS,
  MEALS,
  NOTIFY_DAYS_BEFORE,
  NOTIFY_HOURS,
  type Meal,
  type NotificationPrefs,
  type NotifySwitch,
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
import { saveMealHour, saveNotifyDaysBefore, saveNotifyHour, saveNotifySwitch, type SaveResult } from "./actions";

const HOUR_OPTIONS = NOTIFY_HOURS.map((value) => ({ value, label: formatNotifyHour(value) }));
const DAYS_OPTIONS = NOTIFY_DAYS_BEFORE.map((value) => ({ value, label: formatNotifyDaysBefore(value) }));
const MEAL_OPTIONS = Object.fromEntries(
  MEALS.map(({ meal }) => [meal, MEAL_HOURS[meal].map((value) => ({ value, label: formatNotifyHour(value) }))]),
) as Record<Meal, { value: number; label: string }[]>;
const SAVE_FAILED: SaveError = { status: "error", message: "저장 실패" };

type SaveError = Extract<SaveResult, { status: "error" }>;

// 맨 위 스위치는 이 기기에 알림이 오는지를 보여 준다. 다른 기기도 켜져 있으면 끌 때 그 기기도 끌지 묻는다.
// 그 아래 소비기한 알림과 레시피 추천 알림은 계정에 하나라서, 이 기기가 꺼져 있거나 차단돼 있어도 다른 기기가 켜져 있으면 보여 준다.
// 묶음 스위치를 끄면 그 아래 줄은 회색이 되고 누를 수 없다. 고른 값은 그대로 남는다.
export function NotificationSettings({ prefs }: { prefs: NotificationPrefs }) {
  const hintId = useId();
  /** 이 기기의 상태. 브라우저만 알아서 화면이 뜬 뒤에 읽는다. 읽기 전에는 null */
  const [state, setState] = useState<PushState | null>(null);
  /** 알림을 켠 다른 기기가 있는지. 이 기기가 켜져 있지 않을 때만 화면에 쓴다 */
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
        next !== "on" &&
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
  const onElsewhere = state !== null && state !== "on" && others;
  // 차단된 기기에서는 푸는 곳과, 아래 설정이 보이는 까닭을 두 줄로 같이 보여 준다
  const hints = [getHint(state), onElsewhere ? "다른 기기에 켜져 있음" : null].filter((hint) => hint !== null);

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
        알림 받기
        {/* 상태를 읽기 전에는 자리만 비워 둔다. 꺼짐으로 보였다가 켜짐으로 바뀌지 않게 한다 */}
        {state !== null && (
          <Switch
            checked={state === "on"}
            onCheckedChange={(checked) => void (checked ? turnOn() : askOrTurnOff())}
            disabled={!canSwitch || pending}
            aria-describedby={hints.length > 0 ? hintId : undefined}
          />
        )}
      </label>

      {hints.length > 0 && (
        <div id={hintId} className="px-4 pb-2 text-base text-muted-foreground">
          {hints.map((hint) => (
            <p key={hint}>{hint}</p>
          ))}
        </div>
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
        <KindSettings prefs={prefs} />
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

// 소비기한 알림과 레시피 추천 알림. 묶음마다 스위치 한 줄과 그 아래 줄들이고, 묶음 사이는 줄로 나눈다.
function KindSettings({ prefs }: { prefs: NotificationPrefs }) {
  const expiry = useSavedValue(prefs.expiry_notify_enabled, (on) => saveNotifySwitch("expiry_notify_enabled", on));
  const recipe = useSavedValue(prefs.recipe_notify_enabled, (on) => saveNotifySwitch("recipe_notify_enabled", on));

  return (
    <>
      <section className="mt-2 border-t border-border pt-2">
        <SwitchRow label="소비기한 알림" saved={expiry} />
        <SettingSelect
          label="알림 시간"
          saved={prefs.notify_hour}
          options={HOUR_OPTIONS}
          save={saveNotifyHour}
          disabled={!expiry.value}
        />
        <SettingSelect
          label="알림 시작"
          saved={prefs.notify_days_before}
          options={DAYS_OPTIONS}
          save={saveNotifyDaysBefore}
          disabled={!expiry.value}
        />
      </section>
      <section className="mt-2 border-t border-border pt-2">
        <SwitchRow label="레시피 추천 알림" saved={recipe} />
        {MEALS.map(({ meal, label }) => (
          <MealRow
            key={meal}
            meal={meal}
            label={label}
            on={prefs[`${meal}_notify_enabled`]}
            hour={prefs[`${meal}_notify_hour`]}
            disabled={!recipe.value}
          />
        ))}
      </section>
    </>
  );
}

type SavedValue<T> = {
  value: T;
  change: (next: T) => Promise<void>;
  error: SaveError | null;
};

/**
 * 고르면 바로 화면에 보이고 저장한다. 실패하면 마지막으로 저장한 값으로 돌아가고 이유를 남긴다.
 * 저장을 기다리는 사이 또 고르면 마지막에 고른 쪽의 결과를 따른다.
 */
function useSavedValue<T>(saved: T, save: (value: T) => Promise<SaveResult>): SavedValue<T> {
  const [value, setValue] = useState(saved);
  const [error, setError] = useState<SaveError | null>(null);
  const lastSaved = useRef(saved);
  const latestSave = useRef(0);

  async function change(next: T) {
    const current = ++latestSave.current;
    setValue(next);
    setError(null);
    let result: SaveResult;
    try {
      result = await save(next);
    } catch (cause) {
      // 서버에 닿지 못함 (인터넷 끊김 등)
      console.error("알림 설정: 저장 요청 실패", cause);
      result = SAVE_FAILED;
    }
    if (result.status === "saved") {
      lastSaved.current = next;
    } else if (current === latestSave.current) {
      setValue(lastSaved.current);
      setError(result);
    }
  }

  return { value, change, error };
}

// 묶음을 켜고 끄는 한 줄. 줄 전체를 눌러도 스위치가 바뀐다
function SwitchRow({ label, saved }: { label: string; saved: SavedValue<boolean> }) {
  const errorId = useId();
  return (
    <div>
      <label className="flex h-12 items-center justify-between gap-4 px-4 font-semibold active:bg-muted">
        {label}
        <Switch
          checked={saved.value}
          onCheckedChange={(checked) => void saved.change(checked)}
          aria-invalid={saved.error ? true : undefined}
          aria-describedby={saved.error ? errorId : undefined}
        />
      </label>
      <SaveErrorLine id={errorId} error={saved.error} />
    </div>
  );
}

// 고르면 바로 저장하는 한 줄. 줄 전체를 덮은 투명한 select가 눌려서 휴대폰의 기본 고르기 창이 뜬다.
function SettingSelect({
  label,
  saved,
  options,
  save,
  disabled,
}: {
  label: string;
  saved: number;
  options: { value: number; label: string }[];
  save: (value: number) => Promise<SaveResult>;
  disabled: boolean;
}) {
  const errorId = useId();
  const setting = useSavedValue(saved, save);

  return (
    <div>
      <div
        className={
          disabled
            ? "relative flex h-12 items-center justify-between gap-4 px-4 text-muted-foreground"
            : "relative flex h-12 items-center justify-between gap-4 px-4 active:bg-muted has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-focus-visible:ring-inset"
        }
      >
        <span aria-hidden>{label}</span>
        <SelectedLabel options={options} value={setting.value} />
        <HiddenSelect
          label={label}
          options={options}
          setting={setting}
          errorId={errorId}
          disabled={disabled}
          className="absolute inset-0 size-full"
        />
      </div>
      <SaveErrorLine id={errorId} error={setting.error} />
    </div>
  );
}

// 끼니 한 줄: 이름, 시각, 스위치. 시각 자리만 눌러서 고르고 스위치는 따로 누른다.
// 레시피 추천 알림 전체가 꺼지면 줄 전체가, 이 끼니만 꺼지면 시각이 회색이 되고 누를 수 없다.
function MealRow({
  meal,
  label,
  on,
  hour,
  disabled,
}: {
  meal: Meal;
  label: string;
  on: boolean;
  hour: number;
  disabled: boolean;
}) {
  const errorId = useId();
  const enabled = useSavedValue(on, (next) => saveNotifySwitch(`${meal}_notify_enabled` satisfies NotifySwitch, next));
  const time = useSavedValue(hour, (next) => saveMealHour(meal, next));
  const timeLocked = disabled || !enabled.value;
  const error = enabled.error ?? time.error;

  return (
    <div>
      <div
        className={
          disabled
            ? "flex h-12 items-center gap-2 px-4 text-muted-foreground"
            : "flex h-12 items-center gap-2 px-4"
        }
      >
        <span className="flex-1">{label}</span>
        <div
          className={
            timeLocked
              ? "relative flex h-12 items-center px-2 text-muted-foreground"
              : "relative flex h-12 items-center rounded-sm px-2 active:bg-muted has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-focus-visible:ring-inset"
          }
        >
          <SelectedLabel options={MEAL_OPTIONS[meal]} value={time.value} />
          <HiddenSelect
            label={`${label} 알림 시간`}
            options={MEAL_OPTIONS[meal]}
            setting={time}
            errorId={errorId}
            disabled={timeLocked}
            className="absolute inset-0 size-full"
          />
        </div>
        <Switch
          checked={enabled.value}
          onCheckedChange={(checked) => void enabled.change(checked)}
          disabled={disabled}
          aria-label={`${label} 알림`}
          aria-invalid={enabled.error ? true : undefined}
          aria-describedby={enabled.error ? errorId : undefined}
        />
      </div>
      <SaveErrorLine id={errorId} error={error} />
    </div>
  );
}

function SelectedLabel({ options, value }: { options: { value: number; label: string }[]; value: number }) {
  return (
    <span aria-hidden className="flex items-center gap-1 tabular-nums">
      {options.find((option) => option.value === value)?.label}
      <ChevronDown className="size-5 text-muted-foreground" />
    </span>
  );
}

function HiddenSelect({
  label,
  options,
  setting,
  errorId,
  disabled,
  className,
}: {
  label: string;
  options: { value: number; label: string }[];
  setting: SavedValue<number>;
  errorId: string;
  disabled: boolean;
  className: string;
}) {
  return (
    <select
      aria-label={label}
      aria-invalid={setting.error ? true : undefined}
      aria-describedby={setting.error ? errorId : undefined}
      value={setting.value}
      disabled={disabled}
      onChange={(event) => void setting.change(Number(event.target.value))}
      className={`${className} cursor-pointer appearance-none bg-background text-base text-foreground opacity-0 disabled:cursor-default`}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

function SaveErrorLine({ id, error }: { id: string; error: SaveError | null }) {
  if (!error) return null;
  return (
    <div className="flex items-center justify-between gap-3 px-4 pb-2">
      <p id={id} role="alert" className="text-base text-destructive">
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
  );
}
