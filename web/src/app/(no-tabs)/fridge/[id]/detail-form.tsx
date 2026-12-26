"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode,
} from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { cn } from "cn";
import { ChevronDown, ChevronUp } from "lucide-react";
import { CHOICE, FIELD, LABEL } from "@/components/form-styles";
import { canGoBackInApp } from "@/components/history-tracker";
import { DaysLeft } from "@/components/ingredient/days-left";
import { getIngredientPhoto } from "@/components/ingredient/ingredient-photos";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isNoExpiry, type ShelfLife, type StorageType } from "@/lib/expiry";
import {
  buildInventoryUpdate,
  convertQuantityText,
  EXPIRES_SOURCE_LABELS,
  INVENTORY_SOURCE_LABELS,
  QUANTITY_NOT_POSITIVE,
  resolveExpiry,
  type InventoryEditCurrent,
  type InventoryEditErrors,
} from "@/lib/inventory-edit";
import { finishInventoryItem, type FinishStatus } from "@/lib/inventory-status-actions";
import { isStorableDate } from "@/lib/recognition-save";
import { recipesPath } from "@/lib/recipes-path";
import { formatReviewQuantity, STORAGE_TYPE_LABELS } from "@/lib/review-draft";
import { setPendingUndo } from "@/lib/undo-store";
import { UNITS } from "@/lib/units";
import type { UpdateState } from "./actions";

const STORAGE_OPTIONS = Object.entries(STORAGE_TYPE_LABELS) as [StorageType, string][];

const INITIAL_STATE: UpdateState = { status: "idle" };

/** 다 먹음·버림에 실패한 이유와, 같이 보여 줄 다음 행동 */
type FinishError = { message: string; needsLogin: boolean; notFound: boolean };

const outlineLink = cn(buttonVariants({ variant: "sub", size: "cta" }), "h-11");

/** 수량 칸에 친 글자에서 숫자와 첫 소수점만 남긴다. "-3" → "3", "1.2.3" → "1.23" */
function toQuantityText(value: string): string {
  const kept = value.replace(/[^\d.]/g, "");
  const dot = kept.indexOf(".");
  return dot < 0 ? kept : kept.slice(0, dot + 1) + kept.slice(dot + 1).replace(/\./g, "");
}

/**
 * 재료 상세 화면의 폼. 맨 위에 사진, 이름, 남은 날이 있고, 수량, 단위, 보관 위치, 소비기한을 바로 고치고 [저장]을 누른다.
 * 저장하면 냉장고 목록으로 돌아간다 (보던 탭 그대로).
 */
export function DetailForm({
  inventoryId,
  ingredientId,
  name,
  today,
  action,
  current,
  shelfLife,
  units,
  source,
  rawName,
}: {
  inventoryId: number;
  /** 사전 번호. 이 재료로 만들 레시피를 찾을 때 쓴다 */
  ingredientId: number;
  /** 사전의 표준 이름 */
  name: string;
  /** 한국 기준 오늘 (YYYY-MM-DD) */
  today: string;
  action: (prev: UpdateState, formData: FormData) => Promise<UpdateState>;
  current: InventoryEditCurrent & { quantity: number; unit: string };
  shelfLife: ShelfLife;
  /** 먼저 보여 줄 흔한 단위 (suggestedUnits). [기타]를 누르면 단위 목록 전체가 나온다 */
  units: readonly string[];
  /** 등록 경로 코드 (receipt / photo / manual) */
  source: string;
  /** 영수증·포장지 글자 그대로. 직접 입력이면 null */
  rawName: string | null;
}) {
  const router = useRouter();
  // 로그인한 뒤 이 화면으로 돌아온다
  const pathname = usePathname();
  const id = useId();
  const formRef = useRef<HTMLFormElement>(null);
  // 저장 결과 중 화면에 남길 것(오류)만 둔다. 성공하면 바로 목록으로 가므로 남기지 않는다
  const [state, setState] = useState<UpdateState>(INITIAL_STATE);
  const [saving, startSaving] = useTransition();
  // 다 먹음·버림 처리 (FRIDGE-3). 누른 버튼과 실패 이유
  const [finishing, startFinish] = useTransition();
  const [finishingStatus, setFinishingStatus] = useState<FinishStatus | null>(null);
  const [finishError, setFinishError] = useState<FinishError | null>(null);
  // 저장이든 처리든 서버를 기다리는 동안은 칸과 버튼을 모두 잠근다
  const pending = saving || finishing;

  const [quantity, setQuantity] = useState(formatReviewQuantity(current.quantity));
  const [unit, setUnit] = useState(current.unit);
  const [showAllUnits, setShowAllUnits] = useState(false);
  // 접었을 때 보이는 단위: 흔한 단위 + [기타]에서 고른 단위. 고른 단위가 접으면서 사라지지 않게 한다
  const shortUnits = units.includes(unit) ? units : [...units, unit];
  const [storageType, setStorageType] = useState<StorageType>(current.storage_type);
  // 소비기한 칸을 건드린 뒤의 글자. 건드리지 않았으면 null이고, 칸에는 규칙대로 계산한 날짜가 보인다
  const [expiresText, setExpiresText] = useState<string | null>(null);
  // 저장 전에 화면에서 먼저 막은 이유. 서버에 다시 보내면 지운다
  const [localErrors, setLocalErrors] = useState<InventoryEditErrors | null>(null);

  const serverErrors = state.status === "error" ? state.errors : {};
  const errors = localErrors ?? serverErrors;
  // 칸에 붙지 않는 이유와 다음 행동 버튼 (DESIGN.md 2장: 원인 + 다음 행동). 마지막에 누른 것의 결과를 보여 준다
  const saveError = localErrors === null && state.status === "error" ? state : null;
  const message = finishError?.message ?? saveError?.message;
  const needsLogin = finishError ? finishError.needsLogin : saveError?.needsLogin === true;
  // 다른 탭이나 기기에서 이미 처리한 재료. 이 화면에서 더 할 일이 없으니 목록으로 보낸다
  const notFound = finishError ? finishError.notFound : saveError?.notFound === true;

  // 저장 서버와 같은 규칙으로 보여 준다. 보관 위치를 바꾸면 추정 날짜가 따라 바뀐다
  const expiry = resolveExpiry(current, storageType, expiresText, shelfLife);
  const expiresValue = expiresText ?? expiry.expires_at ?? "";
  // 연도를 키보드로 치는 동안에는 0002-12-30, 0202-12-30처럼 덜 친 날짜가 들어온다.
  // 0002년은 남은 날 계산이 오류를 내고 0202년은 "666203일 지남"이 되니,
  // 저장할 수 없는 날짜(2000~2099년 밖)면 다 칠 때까지 남은 날을 그리지 않는다
  const showDaysLeft =
    !isNoExpiry(expiry.expires_at, shelfLife) &&
    (expiry.expires_at === null || isStorableDate(expiry.expires_at));
  const photo = getIngredientPhoto(name);

  // 저장에 성공하면 목록으로 돌아간다. 서버가 목록 화면을 새로 그리게 해 두어서 고친 값이 바로 보인다.
  // 주소를 직접 쳐서 들어와 돌아갈 화면이 없으면 냉장고로 간다 (뒤로 가기 버튼과 같다)
  const goToList = useCallback(() => {
    if (canGoBackInApp()) router.back();
    else router.replace("/fridge");
  }, [router]);

  // 다 먹음·버림: 확인 창 없이 바로 처리하고 목록으로 돌아간다. 실수는 목록 아래 [되돌리기]로 고친다 (5초).
  // 고치던 칸의 값은 저장하지 않는다
  function finish(status: FinishStatus) {
    if (pending) return;
    setFinishError(null);
    setFinishingStatus(status);
    startFinish(async () => {
      try {
        const result = await finishInventoryItem(inventoryId, status);
        if (!result.ok) {
          setFinishError({
            message: result.message,
            needsLogin: result.needsLogin === true,
            notFound: result.notFound === true,
          });
          return;
        }
        setPendingUndo({ inventoryId, name: result.name, status });
        goToList();
      } catch (error) {
        // 서버에 닿지 못함 (인터넷 끊김 등). 그대로 두면 화면 전체가 오류 화면으로 바뀐다
        console.error("재료 처리: 요청 실패", error);
        setFinishError({ message: "처리 실패", needsLogin: false, notFound: false });
      }
    });
  }

  // 칸 오류가 오면 첫 오류 칸으로 들어간다. 칸에 붙지 않는 오류는 role="alert"가 읽어 준다
  useEffect(() => {
    if (localErrors !== null || state.status === "error") {
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    }
  }, [state, localErrors]);

  // React 19는 <form action>이 끝나면 form.reset()을 불러 select·라디오가 화면에서만 처음 값으로 돌아간다.
  // 그래서 onSubmit에서 저장 서버를 직접 부른다.
  // 목록으로 가는 것도 여기서 한다. "저장됨" 상태를 보고 효과(useEffect)에서 가면 두 가지가 깨진다.
  // - 저장한 값이 바뀌면 page.tsx가 폼을 새로 만들어서(key) "저장됨" 상태가 사라지고 화면에 남는다
  // - Next.js 16은 떠난 화면을 숨겨 두었다가(Activity) 다시 보여 줄 때 효과를 다시 돌려서,
  //   같은 재료 상세에 다시 들어오자마자 목록으로 튕겨 나간다 (node_modules/next/dist/docs/app/guides/preserving-ui-state.md)
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setFinishError(null);
    // 서버와 같은 함수로 먼저 본다. 막히면 서버에 보내지 않는다
    const result = buildInventoryUpdate(
      current,
      { quantity, unit, storageType, expiresAt: expiresText },
      shelfLife,
    );
    if (!result.ok) {
      setLocalErrors(result.errors);
      return;
    }
    setLocalErrors(null);
    const formData = new FormData(event.currentTarget);
    startSaving(async () => {
      try {
        const saved = await action(state, formData);
        if (saved.status === "saved") goToList();
        else setState(saved);
      } catch (error) {
        // 서버에 닿지 못함 (인터넷 끊김 등). 입력한 값은 그대로 둔다
        console.error("재료 수정: 저장 요청 실패", error);
        setState({ status: "error", errors: {}, message: "저장 실패" });
      }
    });
  }

  const errorId = (field: string) => `${id}-${field}-error`;

  let expiryNote: string;
  if (expiresText === "") {
    expiryNote = expiry.expires_at ? "추정" : "기본값 없음";
  } else if (expiry.expires_source) {
    expiryNote = EXPIRES_SOURCE_LABELS[expiry.expires_source];
  } else {
    expiryNote = "소비기한 미등록";
  }

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      noValidate
      aria-busy={pending}
      className="flex flex-1 flex-col"
    >
      <div className="flex min-h-14 items-center gap-3 px-4 pb-2">
        {/* 사진이 없는 재료는 이름이 왼쪽 끝에서 시작한다. 이름이 옆에 있어 읽기 프로그램에는 알리지 않는다 */}
        {photo && (
          <Image
            src={photo}
            alt=""
            width={44}
            height={44}
            unoptimized
            className="size-11 shrink-0 object-contain drop-shadow-photo"
          />
        )}
        <h1 className="min-w-0 flex-1 truncate text-lg font-extrabold">{name}</h1>
        {/* 아래 칸에서 소비기한이나 보관 위치를 바꾸면 저장될 날짜에 맞춰 같이 바뀐다 */}
        {showDaysLeft && (
          <DaysLeft expiresAt={expiry.expires_at} expiresSource={expiry.expires_source} today={today} badge />
        )}
      </div>

      {/* 저장이나 처리를 기다리는 동안은 누를 수 없다. 끝나면 뒤로 가기로 목록에 돌아가는데,
          그 사이 레시피로 넘어가 있으면 목록이 아니라 이 화면으로 온다 */}
      <Link
        href={recipesPath({ ingredientIds: [ingredientId], from: "ingredient" })}
        aria-disabled={pending || undefined}
        tabIndex={pending ? -1 : undefined}
        onClick={(event) => {
          if (pending) event.preventDefault();
        }}
        className={cn(outlineLink, "mx-4 mb-5 aria-disabled:pointer-events-none aria-disabled:opacity-50")}
      >
        이 재료로 만들 레시피
      </Link>

      {/* 저장을 기다리는 동안 칸을 잠근다. 그 사이 고친 값은 저장되지 않기 때문이다 */}
      <fieldset disabled={pending} className="flex min-w-0 flex-1 flex-col gap-4 px-4 pb-8">
        <div className="flex flex-col gap-2">
          <Field label="수량" htmlFor={`${id}-quantity`}>
            <Input
              id={`${id}-quantity`}
              name="quantity"
              inputMode="decimal"
              autoComplete="off"
              value={quantity}
              // 숫자와 소수점 하나만 받는다. "-"는 아예 들어가지 않는다
              onChange={(e) => setQuantity(toQuantityText(e.target.value))}
              aria-invalid={errors.quantity ? true : undefined}
              aria-describedby={errors.quantity ? errorId("quantity") : undefined}
              className={cn(FIELD, "tabular-nums")}
            />
          </Field>
          <FieldError id={errorId("quantity")} message={errors.quantity} />
          {errors.quantity === QUANTITY_NOT_POSITIVE && (
            <p className="text-sm text-ink-sub">다 먹었으면 다 먹음 처리</p>
          )}
        </div>

        <fieldset
          aria-describedby={errors.unit ? errorId("unit") : undefined}
          className="flex flex-col gap-2"
        >
          <legend className={cn("mb-2", LABEL)}>단위</legend>
          {/*
            이 재료에 흔한 단위를 먼저 보여 준다 (suggested-units.ts). 보관 위치와 같은 버튼 줄이다.
            마트마다 파는 단위가 달라서(바나나 kg, 배 봉) [기타]로 단위 목록 전체를 열고 [접기]로 닫는다
          */}
          {/*
            접었을 때 [기타]까지 셋 이하면 아래 보관 위치와 같은 3칸이다.
            그보다 많으면 4칸이고 다음 줄로 가서 375px에서도 좁아지지 않는다
          */}
          <div
            className={cn(
              "grid gap-2",
              !showAllUnits && shortUnits.length < 3 ? "grid-cols-3" : "grid-cols-4",
            )}
          >
            {(showAllUnits ? UNITS : shortUnits).map((value) => (
              <label key={value} className={CHOICE}>
                <input
                  type="radio"
                  name="unit"
                  value={value}
                  checked={unit === value}
                  onChange={() => {
                    // g↔kg, ml↔L이면 양이 그대로가 되게 수량 숫자도 바꾼다 (2000g → 2kg)
                    setQuantity((text) => convertQuantityText(text, unit, value));
                    setUnit(value);
                  }}
                  className="sr-only"
                />
                {value}
              </label>
            ))}
            <button
              type="button"
              aria-expanded={showAllUnits}
              onClick={() => setShowAllUnits((open) => !open)}
              className={cn(
                CHOICE,
                "gap-1",
                showAllUnits && "col-span-4",
              )}
            >
              {showAllUnits ? "접기" : "기타"}
              {showAllUnits ? (
                <ChevronUp aria-hidden className="size-4" />
              ) : (
                <ChevronDown aria-hidden className="size-4" />
              )}
            </button>
          </div>
          <FieldError id={errorId("unit")} message={errors.unit} />
        </fieldset>

        <fieldset className="flex flex-col gap-2">
          <legend className={cn("mb-2", LABEL)}>보관 위치</legend>
          <div className="grid grid-cols-3 gap-2">
            {STORAGE_OPTIONS.map(([value, label]) => (
              <label key={value} className={CHOICE}>
                <input
                  type="radio"
                  name="storage_type"
                  value={value}
                  checked={storageType === value}
                  onChange={() => setStorageType(value)}
                  className="sr-only"
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>

        <Field label="소비기한" htmlFor={`${id}-expires`}>
          {/* 칸을 건드렸는지 서버에 알린다. 건드리지 않았으면 서버가 같은 규칙으로 다시 계산한다 */}
          <input type="hidden" name="expires_edited" value={expiresText === null ? "0" : "1"} />
          <Input
            id={`${id}-expires`}
            type="date"
            name="expires_at"
            value={expiresValue}
            onChange={(e) => setExpiresText(e.target.value)}
            aria-invalid={errors.expiresAt ? true : undefined}
            aria-describedby={cn(`${id}-expiry-note`, errors.expiresAt && errorId("expiresAt"))}
            className={cn(FIELD, "tabular-nums", expiresText === "" && "text-ink-muted")}
          />
          <p id={`${id}-expiry-note`} role="status" className="text-sm text-ink-sub tabular-nums">
            {expiresText === "" && expiry.expires_at ? `${expiry.expires_at} ` : null}
            {expiryNote}
            {/* 포장지·직접 입력 날짜는 보관 위치를 바꿔도 그대로 둔다 (설계 문서 6-3) */}
            {expiry.expiryKept && " · 소비기한 유지"}
          </p>
          <FieldError id={errorId("expiresAt")} message={errors.expiresAt} />
        </Field>

        <dl className="text-sm">
          <InfoRow label="산 날">{current.purchased_at ?? "미등록"}</InfoRow>
          <InfoRow label="등록 경로">{INVENTORY_SOURCE_LABELS[source] ?? source}</InfoRow>
          {rawName !== null && <InfoRow label="원문">{rawName}</InfoRow>}
        </dl>
      </fieldset>

      {/* 아래 고정 바. 주 버튼은 [저장] 하나다. 다 먹음·버림은 테두리 버튼으로 둔다 */}
      <div className="sticky bottom-0 flex flex-col gap-2 border-t border-line-strong bg-background px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)]">
        {message && (
          <div className="flex items-center justify-between gap-3">
            <p role="alert" className="text-warn">
              {message}
            </p>
            {needsLogin && (
              <Link href={`/login?next=${encodeURIComponent(pathname)}`} className={outlineLink}>
                로그인
              </Link>
            )}
            {notFound && (
              // 찾을 수 없는 재료 화면의 버튼과 같은 이름이다
              <button type="button" onClick={goToList} className={outlineLink}>
                냉장고
              </button>
            )}
          </div>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant="sub"
            size="cta"
            disabled={pending}
            onClick={() => finish("consumed")}
            className="h-11"
          >
            {finishing && finishingStatus === "consumed" ? "처리 중" : "다 먹음"}
          </Button>
          <Button
            type="button"
            variant="sub"
            size="cta"
            disabled={pending}
            onClick={() => finish("discarded")}
            className="h-11"
          >
            {finishing && finishingStatus === "discarded" ? "처리 중" : "버림"}
          </Button>
        </div>
        <Button type="submit" variant="main" size="cta" disabled={pending}>
          {saving ? "저장 중" : "저장"}
        </Button>
      </div>
    </form>
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={htmlFor} className={LABEL}>
        {label}
      </label>
      {children}
    </div>
  );
}

// 고칠 수 없는 정보 한 줄. 이름은 왼쪽, 값은 오른쪽이다
function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-10 items-center justify-between gap-6 border-b border-line py-2">
      <dt className="shrink-0 text-ink-sub">{label}</dt>
      <dd className="min-w-0 text-right font-semibold break-words tabular-nums">{children}</dd>
    </div>
  );
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="text-sm text-warn">
      {message}
    </p>
  );
}
