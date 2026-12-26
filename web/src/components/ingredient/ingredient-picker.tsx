"use client";

import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "cn";
import { CHOICE, LABEL } from "@/components/form-styles";
import { Button, buttonVariants } from "@/components/ui/button";
import { CATEGORY_OPTIONS, DEFAULT_UNITS } from "@/lib/custom-ingredient";
import { addCustomIngredient, type AddIngredientResult } from "@/lib/custom-ingredient-actions";
import { STORAGE_TYPE_LABELS, type ReviewIngredient } from "@/lib/review-draft";
import { IngredientSearch, type DictionaryAlias } from "./ingredient-search";

/**
 * 냉장고에 넣을 재료 고르기. 사전에서 검색하고, 없으면 그 자리에서 새 재료를 추가해 바로 고른다 (#303).
 * 직접 입력과 인식 결과 확인이 같이 쓴다.
 */
export function IngredientPicker({
  ingredients,
  aliases,
  label,
  trailing,
  submitVariant,
  onSelect,
  onAdded,
}: {
  ingredients: readonly ReviewIngredient[];
  aliases: readonly DictionaryAlias[];
  label?: string;
  trailing?: ReactNode;
  /** [추가] 버튼 모양. 화면에 주 버튼이 따로 있으면 sub를 쓴다 */
  submitVariant: "main" | "sub";
  onSelect: (ingredient: ReviewIngredient) => void;
  /** 새로 추가했거나 이미 있던 재료. 부르는 쪽 목록에 없을 수 있어 행을 통째로 넘긴다 */
  onAdded: (ingredient: ReviewIngredient) => void;
}) {
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);

  if (creating) {
    return (
      <NewIngredientFields
        name={query}
        submitVariant={submitVariant}
        onCancel={() => setCreating(false)}
        onAdded={onAdded}
      />
    );
  }
  return (
    <IngredientSearch
      label={label}
      labelClassName={LABEL}
      ingredients={ingredients}
      aliases={aliases}
      trailing={trailing}
      // 추가하다 그만두면 친 이름이 칸에 남아 있어 고쳐 칠 수 있다
      defaultQuery={query}
      // 이름이 남아 있으면 추가하다 [취소]를 누른 것이다. 누른 버튼이 사라지므로 검색 칸으로 포커스를 옮긴다
      autoFocus={query !== ""}
      onSelect={({ id }) => {
        const row = ingredients.find((item) => item.id === id);
        if (row) onSelect(row);
      }}
      onCreate={(name) => {
        setQuery(name);
        setCreating(true);
      }}
    />
  );
}

function NewIngredientFields({
  name,
  submitVariant,
  onCancel,
  onAdded,
}: {
  name: string;
  submitVariant: "main" | "sub";
  onCancel: () => void;
  onAdded: (ingredient: ReviewIngredient) => void;
}) {
  const id = useId();
  const pathname = usePathname();
  const nameRef = useRef<HTMLParagraphElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const [category, setCategory] = useState("");
  const [defaultUnit, setDefaultUnit] = useState<string>("개");
  const [storageType, setStorageType] = useState<string>("fridge");
  const [categoryError, setCategoryError] = useState<string>();
  const [failure, setFailure] = useState<Extract<AddIngredientResult, { ok: false }> | null>(null);
  const [pending, startTransition] = useTransition();

  // 눌렀던 [추가] 버튼이 사라져 포커스를 잃으니, 추가할 이름으로 옮겨 화면 읽기 프로그램이 이어 읽게 한다
  useEffect(() => nameRef.current?.focus(), []);
  // 기다리는 동안 칸을 잠그면 [추가]가 포커스를 잃는다. 실패하면 다시 누를 수 있게 돌려놓는다
  useEffect(() => {
    if (failure && !pending) submitRef.current?.focus();
  }, [failure, pending]);

  function handleAdd() {
    setFailure(null);
    if (category === "") {
      setCategoryError("분류를 고르지 않음");
      return;
    }
    startTransition(async () => {
      try {
        const result = await addCustomIngredient({ name, category, defaultUnit, storageType });
        if (result.ok) onAdded(result.ingredient);
        else setFailure(result);
      } catch {
        // 네트워크가 끊기면 서버 액션이 오류를 던진다. 고른 값은 그대로 둔다
        setFailure({ ok: false, message: "추가 실패" });
      }
    });
  }

  return (
    // 직접 입력은 이 칸이 보이는 동안 자주 넣는 재료를 숨긴다
    <fieldset
      data-new-ingredient
      disabled={pending}
      // 직접 입력에서는 바깥 폼 안에 있다. 칸에서 Enter를 누르면 바깥 폼이 제출되지 않고 여기서 추가한다
      onKeyDown={(event) => {
        if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement)) return;
        event.preventDefault();
        handleAdd();
      }}
      className="flex min-w-0 flex-col gap-5"
    >
      <div className="flex flex-col gap-2">
        <span className={LABEL}>새 재료</span>
        <div className="flex min-h-11 items-center justify-between gap-3">
          <p ref={nameRef} tabIndex={-1} className="min-w-0 text-lg font-semibold break-keep wrap-anywhere outline-none">
            {name}
          </p>
          <Button
            type="button"
            variant="ghost"
            aria-label="새 재료 추가 취소"
            onClick={onCancel}
            className="h-11 shrink-0 rounded-sm px-3 font-semibold text-ink-sub active:bg-ink/5"
          >
            취소
          </Button>
        </div>
      </div>

      <Choices
        legend="분류"
        name={`${id}-category`}
        options={CATEGORY_OPTIONS}
        value={category}
        onChange={(value) => {
          setCategory(value);
          setCategoryError(undefined);
        }}
        error={categoryError}
      />
      <Choices
        legend="기본 단위"
        name={`${id}-unit`}
        options={DEFAULT_UNITS.map((unit) => [unit, unit] as const)}
        value={defaultUnit}
        onChange={setDefaultUnit}
      />
      <Choices
        legend="보관 위치"
        name={`${id}-storage`}
        options={Object.entries(STORAGE_TYPE_LABELS)}
        value={storageType}
        onChange={setStorageType}
      />

      <div className="flex flex-col gap-2">
        {failure && (
          <div className="flex items-center justify-between gap-3">
            <p role="alert" className="text-warn">
              {failure.message}
            </p>
            {failure.needsLogin && (
              <Link
                href={`/login?next=${encodeURIComponent(pathname)}`}
                className={cn(buttonVariants({ variant: "sub", size: "cta" }), "h-11 shrink-0")}
              >
                로그인
              </Link>
            )}
          </div>
        )}
        <Button ref={submitRef} type="button" variant={submitVariant} size="cta" onClick={handleAdd}>
          {pending ? "추가 중" : "추가"}
        </Button>
      </div>
    </fieldset>
  );
}

function Choices({
  legend,
  name,
  options,
  value,
  onChange,
  error,
}: {
  legend: string;
  name: string;
  options: readonly (readonly [value: string, label: string])[];
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  return (
    <fieldset aria-describedby={error ? `${name}-error` : undefined} className="flex min-w-0 flex-col gap-2">
      <legend className={cn("mb-2", LABEL)}>{legend}</legend>
      <div className="grid grid-cols-3 gap-2">
        {options.map(([option, label]) => (
          <label key={option} className={CHOICE}>
            <input
              type="radio"
              name={name}
              value={option}
              checked={value === option}
              onChange={() => onChange(option)}
              className="sr-only"
            />
            {label}
          </label>
        ))}
      </div>
      {error && (
        <p id={`${name}-error`} role="alert" className="text-sm text-warn">
          {error}
        </p>
      )}
    </fieldset>
  );
}
