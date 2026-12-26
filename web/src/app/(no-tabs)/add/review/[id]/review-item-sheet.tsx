"use client";

import { useId, useState } from "react";
import { cn } from "cn";
import { CHOICE, FIELD, LABEL } from "@/components/form-styles";
import { IngredientPicker } from "@/components/ingredient/ingredient-picker";
import type { DictionaryAlias } from "@/components/ingredient/ingredient-search";
import { UnitField } from "@/components/ingredient/unit-field";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerTitle } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { getTodayKST, type StorageType } from "@/lib/expiry";
import { isUnit } from "@/lib/manual-entry";
import {
  changeExpiry,
  changePurchase,
  changeStorage,
  isExpiryInputValid,
  isPurchaseInputValid,
  isStorableAmount,
  storedAmount,
  packagePreview,
  parseQuantityInput,
  reviewIssues,
  selectIngredient,
  STORAGE_TYPE_LABELS,
  type ReviewDraft,
  type ReviewIngredient,
} from "@/lib/review-draft";
import { suggestedUnits } from "@/lib/suggested-units";
import { roughWeight } from "@/lib/units";

type Errors = Partial<Record<"ingredient" | "quantity" | "unit" | "storage" | "purchase" | "expires", string>>;

const STORAGE_OPTIONS = Object.entries(STORAGE_TYPE_LABELS) as [StorageType, string][];

/**
 * 품목 편집 시트 (ADD-5). 아래에서 올라온다. 칸 모양은 직접 입력, 재료 상세와 같다 (form-styles.ts).
 * 시트 안에서 고친 값은 [완료]를 눌러야 목록에 반영된다. 밀어서 닫거나 뒤로 가면 고친 값은 버린다.
 * draft가 null이면 닫혀 있다. 다른 품목을 열 때 칸이 새로 채워지도록 쓰는 쪽에서 key를 품목마다 바꾼다.
 */
export function ReviewItemSheet({
  draft,
  isNew,
  showIssues,
  ingredients,
  aliases,
  onAdded,
  onDone,
  onDelete,
  onClose,
}: {
  draft: ReviewDraft | null;
  /** [재료 추가]로 연 시트. 제목과 [삭제] 표시가 다르다 */
  isNew: boolean;
  /** 저장을 눌렀다가 막혀서 연 시트. 고쳐야 할 칸을 처음부터 보여 준다 (결정 로그 L1-10) */
  showIssues: boolean;
  ingredients: readonly ReviewIngredient[];
  aliases: readonly DictionaryAlias[];
  /** 검색에 없는 재료를 새로 추가했을 때. 다른 품목에서도 고를 수 있게 목록에 더한다 */
  onAdded: (ingredient: ReviewIngredient) => void;
  onDone: (draft: ReviewDraft) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  return (
    <Drawer open={draft !== null} onOpenChange={(open) => !open && onClose()}>
      <DrawerContent className="mx-auto max-w-[480px] pb-[env(safe-area-inset-bottom)]">
        {draft && (
          <SheetBody
            draft={draft}
            isNew={isNew}
            showIssues={showIssues}
            ingredients={ingredients}
            aliases={aliases}
            onAdded={onAdded}
            onDone={onDone}
            onDelete={onDelete}
          />
        )}
      </DrawerContent>
    </Drawer>
  );
}

function SheetBody({
  draft: initial,
  isNew,
  showIssues,
  ingredients,
  aliases,
  onAdded,
  onDone,
  onDelete,
}: {
  draft: ReviewDraft;
  isNew: boolean;
  showIssues: boolean;
  ingredients: readonly ReviewIngredient[];
  aliases: readonly DictionaryAlias[];
  /** 검색에 없는 재료를 새로 추가했을 때. 다른 품목에서도 고를 수 있게 목록에 더한다 */
  onAdded: (ingredient: ReviewIngredient) => void;
  onDone: (draft: ReviewDraft) => void;
  onDelete: () => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(initial);
  const [searching, setSearching] = useState(initial.ingredient_id === null);
  // 방금 새로 추가한 재료. 누른 [추가]가 사라지므로 [변경]으로 포커스를 옮긴다
  const [addedId, setAddedId] = useState<number | null>(null);
  const [quantityText, setQuantityText] = useState(initial.quantity === null ? "" : String(initial.quantity));
  const [expiresText, setExpiresText] = useState(initial.expires_at ?? "");
  const [purchaseText, setPurchaseText] = useState(initial.purchased_at);
  // 산 날이 오늘보다 늦은지 볼 때 쓴다. 저장 서버도 한국 기준 오늘로 본다
  const [today] = useState(() => getTodayKST());
  const [errors, setErrors] = useState<Errors>(() => (showIssues ? issuesToErrors(initial, today) : {}));

  const ingredient = ingredients.find((row) => row.id === draft.ingredient_id);
  const parsedQuantity = parseQuantityInput(quantityText);
  const preview =
    parsedQuantity.ok && draft.unit !== null && isUnit(draft.unit) && draft.ingredient_id !== null
      ? packagePreview(draft, parsedQuantity.value, draft.unit, draft.ingredient_id)
      : null;
  const unitWeights = ingredient?.ingredient_unit_conversions ?? [];
  // 포장 용량으로 저장될 양이 있으면 그 값이 정확해서 어림 무게를 보여 주지 않는다
  const weight =
    preview === null && parsedQuantity.ok ? roughWeight(parsedQuantity.value, draft.unit, unitWeights) : null;
  const unit = draft.unit !== null && isUnit(draft.unit) ? draft.unit : null;

  // [완료] 검사는 저장 서버와 같은 함수를 쓴다. 화면에서 통과한 값이 저장에서 거절되지 않게 하기 위해서다
  function handleDone() {
    const next: Errors = {};
    // 재료를 바꾸는 중(검색 칸이 열림)이면 새 재료를 고를 때까지 완료하지 않는다.
    // 원래 재료로 돌아가려면 [취소]를 누른다. 그냥 두면 원래 재료로 "확인 필요"가 지워진 채 저장된다
    if (searching || draft.ingredient_id === null) next.ingredient = "재료를 고르지 않음";
    if (!parsedQuantity.ok) next.quantity = parsedQuantity.error;
    if (draft.unit === null || !isUnit(draft.unit)) next.unit = "단위 목록에서 고르기";
    // 0.0000001kg → 0g처럼 바꾼 뒤 0이 되는 수량
    if (
      parsedQuantity.ok &&
      draft.unit !== null &&
      isUnit(draft.unit) &&
      draft.ingredient_id !== null &&
      !isStorableAmount(storedAmount(draft, parsedQuantity.value, draft.unit, draft.ingredient_id))
    ) {
      next.quantity = "너무 작음";
    }
    if (draft.storage_type === null) next.storage = "보관 위치 없음";
    if (!isPurchaseInputValid(purchaseText, today)) next.purchase = purchaseError(purchaseText, today);
    if (!isExpiryInputValid(expiresText)) next.expires = "2000~2099년 날짜가 아님";
    setErrors(next);
    if (Object.keys(next).length > 0 || !parsedQuantity.ok) return;
    // 사람이 보고 [완료]를 눌렀으니 AI의 "확인 필요" 표시는 지운다
    onDone({ ...draft, quantity: parsedQuantity.value, needs_review: false });
  }

  function handleSelect(row: ReviewIngredient) {
    // 단위가 AI가 읽은 그대로면 앞 재료를 따라 채운 값이 아니다
    const unitFromAi = initial.ai_index !== null && draft.unit === initial.unit;
    const next = selectIngredient(draft, row, unitFromAi ? undefined : ingredient);
    setDraft(next);
    setExpiresText(next.expires_source === "user" ? expiresText : (next.expires_at ?? ""));
    setSearching(false);
    setErrors((prev) => ({ ...prev, ingredient: undefined, unit: undefined, storage: undefined }));
  }

  const title = isNew ? "재료 추가" : (draft.name ?? draft.raw_name ?? "재료");

  return (
    <div className="flex min-h-0 flex-1 flex-col text-ink">
      <div className="flex shrink-0 flex-col gap-0.5 px-4 pt-4 break-keep wrap-anywhere">
        <DrawerTitle className="text-[17px] font-bold">{title}</DrawerTitle>
        {/* 제목이 이미 원문이면(재료를 고르기 전 미등록 품목) 원문 줄을 다시 쓰지 않는다 */}
        {draft.name !== null && draft.raw_name && draft.raw_name.trim() !== draft.name && (
          <p className="text-[13px] text-ink-sub">{draft.raw_name}</p>
        )}
      </div>

      {/* 시트 높이는 화면 높이에서 제한된다. 칸이 넘치면 이 안에서 스크롤한다.
          새 재료를 추가하는 동안에는 아래 칸을 숨긴다. 보관 위치가 두 번 나와서 헷갈린다 */}
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-4 has-data-new-ingredient:[&>*:not(:first-child)]:hidden">
        <div className="flex flex-col gap-1">
          {searching ? (
            <IngredientPicker
              label="재료"
              ingredients={ingredients}
              aliases={aliases}
              // 주 버튼은 아래 [완료]다
              submitVariant="sub"
              onSelect={handleSelect}
              onAdded={(row) => {
                onAdded(row);
                setAddedId(row.id);
                handleSelect(row);
              }}
              // [변경]으로 연 검색이면 [변경]이 있던 자리에 [취소]를 둔다. 처음부터 재료가 없던 품목은 돌아갈 재료가 없다
              trailing={
                draft.ingredient_id !== null && (
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label="재료 변경 취소"
                    onClick={() => {
                      setSearching(false);
                      setErrors((prev) => ({ ...prev, ingredient: undefined }));
                    }}
                    className="h-11 shrink-0 rounded-sm px-3 font-semibold text-ink-sub active:bg-ink/5"
                  >
                    취소
                  </Button>
                )
              }
            />
          ) : (
            <div className="flex flex-col gap-2">
              <span className={LABEL}>재료</span>
              <div className="flex h-11 items-center justify-between">
                <span className="text-lg font-semibold">{draft.name}</span>
                <Button
                  type="button"
                  variant="ghost"
                  autoFocus={draft.ingredient_id !== null && draft.ingredient_id === addedId}
                  aria-label={`${draft.name}, 재료 변경`}
                  onClick={() => setSearching(true)}
                  className="h-11 rounded-sm px-3 font-semibold text-ink-sub active:bg-ink/5"
                >
                  변경
                </Button>
              </div>
            </div>
          )}
          <FieldError id={`${id}-ingredient`} message={errors.ingredient} />
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor={`${id}-quantity`} className={LABEL}>
            수량
          </label>
          <Input
            id={`${id}-quantity`}
            inputMode="decimal"
            autoComplete="off"
            value={quantityText}
            onChange={(e) => {
              setQuantityText(e.target.value);
              // 고치기 시작하면 앞의 오류는 지운다. 다시 틀리면 [완료]를 누를 때 다시 알려 준다
              setErrors((prev) => ({ ...prev, quantity: undefined }));
            }}
            aria-invalid={errors.quantity ? true : undefined}
            aria-describedby={
              errors.quantity ? `${id}-quantity-error` : (preview ?? weight) ? `${id}-preview` : undefined
            }
            className={cn(FIELD, "tabular-nums")}
          />
          <FieldError id={`${id}-quantity-error`} message={errors.quantity} />
          {/* 포장 단위로 넣으면 실제로 저장될 양, 통·포기면 g으로 바꾼 어림값.
              단위만 바꾸고 수량을 그대로 두는 실수를 줄인다 */}
          {(preview ?? weight) && (
            <p id={`${id}-preview`} className="text-sm text-ink-sub tabular-nums">
              {preview ? `= ${preview}` : weight}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <UnitField
            key={draft.ingredient_id}
            name={`${id}-unit`}
            // AI가 읽은 단위도 먼저 보여 준다. 사용자가 추가한 재료는 앞에서 고른 재료의 단위라 넣지 않는다. 재료를 고르기 전에는 사전 기본 단위를 몰라 개와 g만 나온다
            units={suggestedUnits(
              ingredient?.default_unit ?? "개",
              unitWeights.map((row) => row.unit),
              initial.ai_index !== null ? initial.unit : null,
            )}
            value={unit}
            onChange={(value) => {
              setDraft({ ...draft, unit: value });
              setErrors((prev) => ({ ...prev, unit: undefined }));
            }}
            errorId={`${id}-unit-error`}
            error={errors.unit}
          />
          {/* 단위 목록에 없는 단위(판, 병)가 왔으면 아무것도 고르지 않은 채로 두고 받은 단위를 보여 준다 (결정 로그 L1-12) */}
          {unit === null && draft.unit !== null && (
            <p className="text-sm text-ink-sub">인식한 단위 {draft.unit}</p>
          )}
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className={cn("mb-2", LABEL)}>보관 위치</legend>
          <div className="grid grid-cols-3 gap-2">
            {STORAGE_OPTIONS.map(([value, label]) => (
              <label key={value} className={CHOICE}>
                <input
                  type="radio"
                  name={`${id}-storage`}
                  value={value}
                  checked={draft.storage_type === value}
                  onChange={() => {
                    const next = changeStorage(draft, value, ingredient);
                    setDraft(next);
                    if (next.expires_source !== "user") setExpiresText(next.expires_at ?? "");
                    setErrors((prev) => ({ ...prev, storage: undefined }));
                  }}
                  className="sr-only"
                />
                {label}
              </label>
            ))}
          </div>
          <FieldError id={`${id}-storage`} message={errors.storage} />
        </fieldset>

        {/* 산 날. 영수증 구매일을 잘못 읽었을 때(오늘보다 늦은 날 등) 고칠 수 있게 둔다 */}
        <div className="flex flex-col gap-2">
          <label htmlFor={`${id}-purchase`} className={LABEL}>
            산 날
          </label>
          <Input
            id={`${id}-purchase`}
            type="date"
            min="2000-01-01"
            max={today}
            value={purchaseText}
            onChange={(e) => {
              setPurchaseText(e.target.value);
              setErrors((prev) => ({ ...prev, purchase: undefined }));
              if (isPurchaseInputValid(e.target.value, today)) {
                const next = changePurchase(draft, e.target.value, ingredient);
                setDraft(next);
                if (next.expires_source !== "user") setExpiresText(next.expires_at ?? "");
              }
            }}
            aria-invalid={errors.purchase ? true : undefined}
            aria-describedby={errors.purchase ? `${id}-purchase-error` : undefined}
            className={cn(FIELD, "tabular-nums")}
          />
          <FieldError id={`${id}-purchase-error`} message={errors.purchase} />
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor={`${id}-expires`} className={LABEL}>
            소비기한
          </label>
          <Input
            id={`${id}-expires`}
            type="date"
            min="2000-01-01"
            max="2099-12-31"
            value={expiresText}
            onChange={(e) => {
              setExpiresText(e.target.value);
              setErrors((prev) => ({ ...prev, expires: undefined }));
              if (isExpiryInputValid(e.target.value)) setDraft(changeExpiry(draft, e.target.value, ingredient));
            }}
            aria-invalid={errors.expires ? true : undefined}
            aria-describedby={draft.expires_source === "estimated" ? `${id}-estimated` : undefined}
            className={cn(FIELD, "tabular-nums")}
          />
          {draft.expires_source === "estimated" && (
            <p id={`${id}-estimated`} className="text-sm text-ink-sub">
              추정
            </p>
          )}
          <FieldError id={`${id}-expires-error`} message={errors.expires} />
        </div>
      </div>

      {/* 삭제는 [완료]와 떨어뜨린다 (DESIGN.md 5장). 지운 품목은 목록에서 되돌릴 수 있다 */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-line-strong px-4 py-3">
        {isNew ? (
          <span />
        ) : (
          <Button
            type="button"
            variant="ghost"
            onClick={onDelete}
            className="-ml-3 h-12 rounded-sm px-3 text-[15px] font-semibold text-warn active:bg-ink/5"
          >
            삭제
          </Button>
        )}
        <Button type="button" variant="main" size="cta" onClick={handleDone} className="min-w-28">
          완료
        </Button>
      </div>
    </div>
  );
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="text-sm text-warn">
      {message}
    </p>
  );
}

function purchaseError(text: string, today: string): string {
  if (text === "") return "산 날 없음";
  return text > today ? "오늘보다 늦음" : "2000년 이후 날짜가 아님";
}

function issuesToErrors(draft: ReviewDraft, today: string): Errors {
  const issues = reviewIssues(draft, today);
  return {
    ingredient: issues.unmatched ? "재료를 고르지 않음" : undefined,
    quantity: issues.noQuantity ? "수량 없음" : issues.badAmount ? "너무 작음" : undefined,
    unit: issues.badUnit ? "단위 목록에서 고르기" : undefined,
    storage: issues.noStorage && !issues.unmatched ? "보관 위치 없음" : undefined,
    purchase: issues.badPurchase ? purchaseError(draft.purchased_at, today) : undefined,
    expires: issues.badExpiry ? "2000~2099년 날짜가 아님" : undefined,
  };
}
