"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { cn } from "cn";
import { CHOICE, FIELD, FOCUS, LABEL } from "@/components/form-styles";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { IngredientPicker } from "@/components/ingredient/ingredient-picker";
import type { DictionaryAlias } from "@/components/ingredient/ingredient-search";
import { UnitField } from "@/components/ingredient/unit-field";
import { withAdded } from "@/lib/custom-ingredient";
import { getTodayKST, isStorageType, type StorageType } from "@/lib/expiry";
import { initialUnit, suggestedUnits } from "@/lib/suggested-units";
import { roughWeight, type Unit, type UnitWeight } from "@/lib/units";
import { previewExpiry } from "@/lib/manual-entry";
import { ensureFlow, reopenManualFlow, submitManualFlow } from "@/lib/registration-flow";
import { saveManualEntry, type SaveState } from "./actions";
import { FREQUENT_INGREDIENTS } from "./frequent-ingredients";

/** 사전(ingredients) 행 중 이 화면이 쓰는 칸 */
export type DictionaryRow = {
  id: number;
  name: string;
  default_unit: string;
  storage_type: string;
  shelf_life_fridge_days: number | null;
  shelf_life_freezer_days: number | null;
  shelf_life_room_days: number | null;
  ingredient_unit_conversions: readonly UnitWeight[];
};

const STORAGE_OPTIONS: { value: StorageType; label: string }[] = [
  { value: "fridge", label: "냉장" },
  { value: "freezer", label: "냉동" },
  { value: "room", label: "실온" },
];

const INITIAL_STATE: SaveState = { status: "idle" };

const conversionUnits = (row: DictionaryRow) => row.ingredient_unit_conversions.map((item) => item.unit);

export function ManualEntryForm({
  ingredients,
  aliases,
  today,
}: {
  ingredients: readonly DictionaryRow[];
  aliases: readonly DictionaryAlias[];
  /** 한국 기준 오늘 (YYYY-MM-DD). 산 날 기본값. 서버와 브라우저 날짜가 어긋나지 않게 서버에서 한 번 계산해 넘긴다 */
  today: string;
}) {
  const [state, formAction, pending] = useActionState(saveManualEntry, INITIAL_STATE);

  // "저장하고 하나 더"로 저장에 성공했을 때만 칸을 처음 상태로 돌린다.
  // key를 state에서 바로 만들면 저장 성공 다음의 오류에서도 key가 바뀌어, 입력과 오류 이유가 같이 사라진다.
  const [formKey, setFormKey] = useState(0);
  // 이 화면에서 추가한 재료 (#303). [저장하고 하나 더]로 칸을 비운 뒤에도 검색에 나오게 여기서 들고 있는다
  const [added, setAdded] = useState<DictionaryRow[]>([]);
  if (state.status === "saved" && state.savedAt !== formKey) setFormKey(state.savedAt);

  useEffect(() => {
    if (state.status === "error") reopenManualFlow();
  }, [state]);

  return (
    <div className="flex flex-col px-4 pt-3 pb-8">
      {/* 화면 읽기 프로그램이 바뀐 글자를 읽도록 칸은 늘 둔다. 저장하기 전에는 자리를 차지하지 않는다 */}
      <p role="status" className={cn("font-semibold", state.status === "saved" && "pb-3")}>
        {state.status === "saved" ? `${state.name} 저장됨` : null}
      </p>
      <EntryFields
        key={formKey}
        ingredients={withAdded(ingredients, added)}
        aliases={aliases}
        onAdded={(row) => setAdded((prev) => withAdded(prev, [row]))}
        // 처음에는 서버가 계산한 오늘을 쓴다 (서버·브라우저 날짜가 어긋나지 않게).
        // "저장하고 하나 더"로 칸을 비울 때는 브라우저에서만 일어나니, 그 사이 자정이 지났을 수 있어 다시 계산한다
        today={formKey === 0 ? today : getTodayKST()}
        state={state}
        formAction={formAction}
        pending={pending}
        // 하나 저장한 뒤에는 바로 다음 재료를 찾을 수 있게 검색 칸에 들어간다
        focusSearchOnMount={formKey !== 0}
      />
    </div>
  );
}

function EntryFields({
  ingredients,
  aliases,
  onAdded,
  today,
  state,
  formAction,
  pending,
  focusSearchOnMount,
}: {
  ingredients: readonly DictionaryRow[];
  aliases: readonly DictionaryAlias[];
  onAdded: (row: DictionaryRow) => void;
  today: string;
  state: SaveState;
  formAction: (formData: FormData) => void;
  pending: boolean;
  focusSearchOnMount: boolean;
}) {
  const id = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [selected, setSelected] = useState<DictionaryRow | null>(null);
  // 방금 새로 추가한 재료. 누른 [추가]가 사라지므로 [변경]으로 포커스를 옮긴다
  const [addedId, setAddedId] = useState<number | null>(null);
  const [quantity, setQuantity] = useState("1");
  const [unit, setUnit] = useState<Unit>("개");
  const [storageType, setStorageType] = useState<StorageType>("fridge");
  const [purchasedAt, setPurchasedAt] = useState(today);
  const [expiresAt, setExpiresAt] = useState("");
  // 재료를 바꾸면 앞 재료로 저장할 때 난 오류는 더 맞지 않으니 숨긴다. 다음 저장 결과가 오면 다시 보인다
  const [dismissed, setDismissed] = useState<SaveState | null>(null);

  const visible = state === dismissed ? INITIAL_STATE : state;
  const errors = visible.status === "error" ? visible.errors : {};
  const message = visible.status === "error" ? visible.message : undefined;
  const needsLogin = visible.status === "error" && visible.needsLogin === true;

  useEffect(() => {
    if (focusSearchOnMount) {
      formRef.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus();
    }
  }, [focusSearchOnMount]);

  // 칸 오류가 오면 첫 오류 칸으로 들어간다. 칸에 붙지 않는 오류(로그인, 저장 실패)는 role="alert"가 읽어 준다
  useEffect(() => {
    if (state.status === "error") {
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    }
  }, [state]);

  // 누른 저장 버튼. 기다리는 동안 그 버튼에만 "저장 중"을 보여 준다
  const [pendingIntent, setPendingIntent] = useState<string | null>(null);

  // 미리 보기와 산 날 최대값은 그릴 때마다 브라우저에서 오늘을 다시 계산한다.
  // 화면을 연 날(today)을 쓰면 자정이 지난 뒤 서버가 계산하는 날짜와 하루 어긋나고, 달력에서 새 오늘을 고를 수 없다.
  // 이 칸들은 재료를 고른 뒤(브라우저에서만)에 보이므로 서버에서 그린 화면과 어긋나지 않는다.
  const liveToday = selected ? getTodayKST() : today;

  // 소비기한을 비워 두면 저장할 때 채워질 날짜. 보관 위치·산 날을 바꾸면 따라 바뀐다.
  // 직접 넣은 날짜는 보관 위치를 바꿔도 그대로 둔다 (설계 문서 6-3)
  const estimated =
    selected && expiresAt === ""
      ? previewExpiry(purchasedAt, storageType, selected, liveToday)
      : null;

  // React 19는 <form action={함수}>가 끝나면 결과와 상관없이 form.reset()을 부른다.
  // 그러면 단위와 보관 위치 라디오가 화면에서만 처음 값으로 돌아가, 보이는 값과 저장될 값이 달라진다.
  // 그래서 action 대신 onSubmit에서 직접 부르고, 누른 버튼(intent)은 submitter로 담는다.
  // 저장할 값은 이 순간의 값이다. 기다리는 동안 고친 값은 저장되지 않으니 아래 fieldset으로 칸을 잠근다.
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const formData = new FormData(event.currentTarget, submitter);
    const flowId = submitManualFlow();
    if (flowId) formData.set("flow_id", flowId);
    setPendingIntent(formData.get("intent")?.toString() ?? null);
    startTransition(() => formAction(formData));
  }

  function selectIngredient(row: DictionaryRow | null) {
    setDismissed(state);
    setSelected(row);
    if (!row) return;
    // [저장하고 하나 더]로 저장한 뒤라면 여기서 다음 등록이 시작된다
    ensureFlow("manual");
    // 고르면 사전 기본값으로 채운다. 수량과 날짜는 사용자가 넣은 값을 둔다
    setUnit(initialUnit(row.default_unit, conversionUnits(row)));
    setStorageType(isStorageType(row.storage_type) ? row.storage_type : "fridge");
  }

  const weight = selected && roughWeight(Number(quantity), unit, selected.ingredient_unit_conversions);

  const errorId = (field: string) => `${id}-${field}-error`;
  const describedBy = (...ids: (string | false | null | undefined)[]) =>
    ids.filter(Boolean).join(" ") || undefined;

  return (
    <form ref={formRef} onSubmit={handleSubmit} noValidate aria-busy={pending}>
      {/*
        저장 응답을 기다리는 동안 칸, 보관 위치, [변경], 저장 버튼을 모두 잠근다.
        잠그지 않으면 기다리는 사이 고친 값은 저장되지 않는데, 저장이 끝나면 칸이 비워지거나(하나 더)
        냉장고로 넘어가서(저장) 고친 값이 말없이 사라진다.
      */}
      <fieldset disabled={pending} className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-1">
        {/*
          고르면 검색 칸을 고른 재료 이름으로 바꾼다.
          검색 칸을 그대로 두면 다른 이름을 쳐도 아래 칸과 저장될 재료는 앞에서 고른 재료로 남아,
          화면에 보이는 재료와 다른 재료가 저장될 수 있다.
        */}
        {selected ? (
          <div className="flex flex-col gap-2">
            <span className={LABEL}>재료</span>
            <div className="flex h-11 items-center justify-between">
              <span className="text-lg font-semibold">{selected.name}</span>
              <Button
                type="button"
                variant="ghost"
                autoFocus={selected.id === addedId}
                aria-label={`${selected.name}, 재료 변경`}
                onClick={() => selectIngredient(null)}
                className="h-11 rounded-sm px-3 text-ink-sub font-semibold active:bg-ink/5"
              >
                변경
              </Button>
            </div>
          </div>
        ) : (
          // 검색 칸에 글자를 치면 결과가 바로 아래에 나오므로, 그동안 자주 넣는 재료는 숨긴다.
          // 검색 부품에는 보이지 않는 input이 하나 더 있어서 role=combobox로 검색 칸만 가리킨다
          // 글자가 있는지는 안내 글자(placeholder)가 보이는지로 안다. 검색 부품에서 안내 글자를 빼면 숨겨지지 않는다
          <div className="group/entry">
            <IngredientPicker
              ingredients={ingredients}
              aliases={aliases}
              submitVariant="main"
              onSelect={selectIngredient}
              onAdded={(row) => {
                onAdded(row);
                setAddedId(row.id);
                selectIngredient(row);
              }}
            />
            <FrequentIngredients
              ingredients={ingredients}
              onSelect={selectIngredient}
              className="mt-3.5 group-has-[[role=combobox]:not(:placeholder-shown)]/entry:hidden group-has-data-new-ingredient/entry:hidden"
            />
          </div>
        )}
        <FieldError id={errorId("ingredient")} message={errors.ingredient} />
      </div>

      {selected && (
        <>
          <input type="hidden" name="ingredient_id" value={selected.id} />

          <Field label="수량" htmlFor={`${id}-quantity`} errorId={errorId("quantity")} error={errors.quantity}>
            <Input
              id={`${id}-quantity`}
              name="quantity"
              inputMode="decimal"
              autoComplete="off"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              aria-invalid={errors.quantity ? true : undefined}
              aria-describedby={describedBy(errors.quantity && errorId("quantity"), weight && `${id}-weight`)}
              className={cn(FIELD, "tabular-nums")}
            />
            {weight && (
              <p id={`${id}-weight`} className="text-sm text-ink-sub tabular-nums">
                {weight}
              </p>
            )}
          </Field>

          {/* 여기서는 단위를 바꿔도 수량을 바꾸지 않는다. 300을 먼저 치고 g을 고르는 사람이 있어서다 */}
          <UnitField
            key={selected.id}
            name="unit"
            units={suggestedUnits(selected.default_unit, conversionUnits(selected))}
            value={unit}
            onChange={setUnit}
            errorId={errorId("unit")}
            error={errors.unit}
          />

          <fieldset
            aria-describedby={describedBy(errors.storageType && errorId("storageType"))}
            className="flex flex-col gap-2"
          >
            <legend className={cn("mb-2", LABEL)}>보관 위치</legend>
            <div className="grid grid-cols-3 gap-2">
              {STORAGE_OPTIONS.map((option) => (
                <label
                  key={option.value}
                  className={CHOICE}
                >
                  <input
                    type="radio"
                    name="storage_type"
                    value={option.value}
                    checked={storageType === option.value}
                    onChange={() => setStorageType(option.value)}
                    className="sr-only"
                  />
                  {option.label}
                </label>
              ))}
            </div>
            <FieldError id={errorId("storageType")} message={errors.storageType} />
          </fieldset>

          <Field label="산 날" htmlFor={`${id}-purchased`} errorId={errorId("purchasedAt")} error={errors.purchasedAt}>
            <Input
              id={`${id}-purchased`}
              type="date"
              name="purchased_at"
              max={liveToday}
              value={purchasedAt}
              onChange={(e) => setPurchasedAt(e.target.value)}
              aria-invalid={errors.purchasedAt ? true : undefined}
              aria-describedby={describedBy(errors.purchasedAt && errorId("purchasedAt"))}
              className={cn(FIELD, "tabular-nums")}
            />
          </Field>

          <Field label="소비기한" htmlFor={`${id}-expires`} errorId={errorId("expiresAt")} error={errors.expiresAt}>
            <Input
              id={`${id}-expires`}
              type="date"
              name="expires_at"
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
              aria-invalid={errors.expiresAt ? true : undefined}
              aria-describedby={describedBy(
                expiresAt === "" && `${id}-estimated`,
                errors.expiresAt && errorId("expiresAt"),
              )}
              className={cn(FIELD, "tabular-nums", expiresAt === "" && "text-ink-muted")}
            />
            {expiresAt === "" && (
              <p id={`${id}-estimated`} className="text-sm text-ink-sub tabular-nums">
                {estimated ? `${estimated} 추정` : "기본값 없음"}
              </p>
            )}
          </Field>

          <div className="flex flex-col gap-2">
            {message && (
              <div className="flex items-center justify-between gap-3">
                <p role="alert" className="text-warn">
                  {message}
                </p>
                {/* 오류는 원인 + 다음 행동 (DESIGN.md 2장). 로그인한 뒤 이 화면으로 돌아온다 */}
                {needsLogin && (
                  <Link
                    href="/login?next=/add/manual"
                    className={cn(buttonVariants({ variant: "sub", size: "cta" }), "h-11")}
                  >
                    로그인
                  </Link>
                )}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="submit"
                name="intent"
                value="more"
                variant="sub"
                size="cta"
                disabled={pending}
              >
                {pending && pendingIntent === "more" ? "저장 중" : "저장하고 하나 더"}
              </Button>
              <Button
                type="submit"
                name="intent"
                value="done"
                variant="main"
                size="cta"
                disabled={pending}
              >
                {pending && pendingIntent === "done" ? "저장 중" : "저장"}
              </Button>
            </div>
          </div>
        </>
      )}
      </fieldset>
    </form>
  );
}

// 자주 넣는 재료. 누르면 검색해서 고른 것과 같다
function FrequentIngredients({
  ingredients,
  onSelect,
  className,
}: {
  ingredients: readonly DictionaryRow[];
  onSelect: (row: DictionaryRow) => void;
  className?: string;
}) {
  const labelId = useId();
  const rows = FREQUENT_INGREDIENTS.flatMap(
    (name) => ingredients.find((item) => item.name === name) ?? [],
  );
  if (rows.length === 0) return null;

  return (
    <div role="group" aria-labelledby={labelId} className={cn("flex flex-col gap-2", className)}>
      <span id={labelId} className={LABEL}>
        자주 넣는 재료
      </span>
      <div className="flex flex-wrap gap-2">
        {rows.map((row) => (
          <button
            key={row.id}
            type="button"
            onClick={() => onSelect(row)}
            // 보이는 높이는 시안대로 36px, 누르는 곳은 위아래 4px씩 넓혀 44px (DESIGN.md 5장)
            className={cn(
              "relative h-9 min-w-11 rounded-sm border border-line-strong bg-background px-3.5 text-sm font-medium text-ink outline-none before:absolute before:-inset-x-px before:-inset-y-[5px] active:bg-muted disabled:opacity-50",
              FOCUS,
            )}
          >
            {row.name}
          </button>
        ))}
      </div>
    </div>
  );
}

function Field({
  label,
  htmlFor,
  errorId,
  error,
  children,
}: {
  label: string;
  htmlFor: string;
  errorId: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={htmlFor} className={LABEL}>
        {label}
      </label>
      {children}
      <FieldError id={errorId} message={error} />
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
