"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, X } from "lucide-react";
import { FOCUS, LABEL } from "@/components/form-styles";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerTitle } from "@/components/ui/drawer";
import {
  EXCLUDED_GROUP_GRID,
  EXCLUDED_GROUPS,
  getExcludedGroup,
  resolveExcludedIds,
  SEAFOOD_PARTS,
} from "@/lib/excluded-groups";
import { cn } from "@/lib/utils";
import {
  isSeafoodPart,
  pickGroup,
  removeGroup,
  searchableGroups,
  stillExcluded,
  toggleMember,
  visibleItems,
  type ExcludedSelection,
} from "./excluded-selection";
import { IngredientChecklist } from "./ingredient-checklist";
import { IngredientPhotoGrid } from "./ingredient-photo-grid";
import {
  IngredientSearch,
  type DictionaryAlias,
  type SelectedIngredient,
} from "./ingredient-search";
import { searchGroups, searchIngredients } from "./search-ingredients";

// 추천에서 뺄 재료 고르기. 온보딩(AUTH-3, 시안 14)과 재료 설정(MY-3, 시안 10)이 같이 쓴다.
// 해산물, 유제품 같은 묶음은 사진 표에서, 나머지 묶음과 재료 하나하나는 검색해서 고른다 (#285).
// 고른 묶음은 칩 하나로 보인다. 칩의 이름을 누르면 묶음에 든 재료를 하나씩 끌 수 있고, ×를 누르면 묶음이 풀린다.
// 제목은 부르는 쪽이 둔다. 온보딩은 처음 보는 사람도 바로 알게 "못 먹는 재료", 재료 설정은 앱에서 쓰는 이름 "제외 재료"다.

/** 제목 아래 설명 한 줄. 두 화면이 같은 말을 써서 "제외"라는 이름을 온보딩에서 먼저 알린다 */
export const EXCLUDED_HINT = "선택한 재료가 들어간 레시피는 추천에서 제외";

// 걸러 준다고 믿으면 위험해서 누르지 않아도 보이게 둔다. 알레르기 안내라 ~합니다로 쓴다 (DESIGN.md 2장의 예외)
const EXCLUDED_NOTICE =
  "양념이나 가공식품에 든 재료까지 모두 제외하지는 못합니다. 알레르기가 있다면 제품 라벨 확인을 권장합니다.";

const GRID_LABEL = "자주 빼는 재료";
const GRID_ITEMS = EXCLUDED_GROUP_GRID.map(({ key, photoName }) => ({
  id: key,
  name: getExcludedGroup(key)!.name,
  photoName,
  opensSheet: key === "seafood",
}));
const PART_ITEMS = SEAFOOD_PARTS.map((key) => ({ id: key, name: getExcludedGroup(key)!.name }));

/** 아래에서 올라오는 창. 해산물의 종류를 고르거나, 고른 묶음에 든 재료를 끈다 */
type Sheet = { kind: "seafood" } | { kind: "members"; key: string };

export function ExcludedPicker({
  screen,
  ingredients,
  aliases,
  excluded,
  onChange,
  disabled,
  covered = false,
}: {
  /** 두 화면은 칩의 모양과 자리만 다르다 (시안 14, 10) */
  screen: "onboarding" | "settings";
  /** 고를 수 있는 사전 전체 (물 제외) */
  ingredients: readonly SelectedIngredient[];
  aliases: readonly DictionaryAlias[];
  excluded: ExcludedSelection;
  onChange: (excluded: ExcludedSelection) => void;
  disabled: boolean;
  /** 부르는 쪽이 다른 창을 띄웠는지. 창 두 개가 겹치지 않게 이쪽 창을 내린다 */
  covered?: boolean;
}) {
  const { items, groups } = excluded;
  const [sheet, setSheet] = useState<Sheet | null>(null);
  // 내려가는 동안 내용이 비지 않게 열림은 따로 둔다
  const [sheetOpen, setSheetOpen] = useState(false);
  // 창을 둔 채 나가도 다른 화면 위에 창이 남지 않게 닫는다 (Next.js는 떠난 화면을 숨겨 두었다가 다시 보여 준다)
  useEffect(() => () => setSheetOpen(false), []);

  const membersByKey = useMemo(
    () =>
      new Map<string, SelectedIngredient[]>(
        EXCLUDED_GROUPS.map(({ key, members }) => {
          const names = new Set(members);
          return [key, ingredients.filter((item) => names.has(item.name))];
        }),
      ),
    [ingredients],
  );
  // 이미 빠지는 재료(하나씩 고른 것과 묶음에 든 것)는 검색 결과에 다시 나오지 않게 한다
  const [picked, searchable] = useMemo(() => {
    const ids = new Set(resolveExcludedIds(items.map(({ id }) => id), groups, ingredients));
    return [ingredients.filter(({ id }) => ids.has(id)), ingredients.filter(({ id }) => !ids.has(id))];
  }, [ingredients, items, groups]);
  const groupsToSearch = useMemo(
    () => searchableGroups(groups).map(({ key, name }) => ({ key, name, count: membersByKey.get(key)!.length })),
    [groups, membersByKey],
  );
  const chipItems = visibleItems(excluded);

  const checkedKeys = new Set<string>(groups.map((row) => row.group_key));
  const checkedCells = new Set(checkedKeys);
  if (groups.some(isSeafoodPart)) checkedCells.add("seafood");

  function setGroup(key: string, on: boolean) {
    onChange({ items, groups: on ? pickGroup(groups, key, ingredients) : removeGroup(groups, key) });
  }
  function openSheet(next: Sheet) {
    setSheet(next);
    setSheetOpen(true);
  }

  // 이미 고른 것을 찾으면 앱이 모르는 재료로 보이지 않게 알려 준다
  function emptyText(query: string) {
    const names = searchGroups(query, EXCLUDED_GROUPS);
    return names.length > 0 || searchIngredients(query, picked, aliases, 1).length > 0 ? "이미 선택한 재료" : null;
  }

  const isSettings = screen === "settings";
  const search = (
    <fieldset disabled={disabled} className="min-w-0">
      <IngredientSearch
        ingredients={searchable}
        aliases={aliases}
        groups={groupsToSearch}
        label={isSettings ? undefined : "다른 재료 검색"}
        labelClassName={isSettings ? LABEL : "sr-only"}
        placeholder={isSettings ? "검색해서 추가" : "다른 재료 검색 (예: 오이, 토마토)"}
        clearOnSelect
        onSelect={(item) => {
          if (!items.some((other) => other.id === item.id)) onChange({ items: [...items, item], groups });
        }}
        onSelectGroup={(key) => setGroup(key, true)}
        emptyText={emptyText}
      />
    </fieldset>
  );
  const chips = (groups.length > 0 || chipItems.length > 0) && (
    <ul
      aria-label="선택한 재료"
      className={cn("flex flex-wrap gap-x-2", isSettings ? "mb-3 gap-y-2.5" : "mb-2 gap-y-2")}
    >
      {groups.map((row) => {
        const name = getExcludedGroup(row.group_key)?.name;
        const members = membersByKey.get(row.group_key);
        if (!name || !members) return null;
        const on = members.filter(({ id }) => !row.off_ingredient_ids.includes(id)).length;
        return (
          <li
            key={row.group_key}
            className={cn("flex rounded-sm border", isSettings ? SETTINGS_CHIP : ONBOARDING_CHIP, disabled && "opacity-50")}
          >
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label={`${name} 재료 ${members.length}개 중 ${on}개 제외`}
              onClick={() => openSheet({ kind: "members", key: row.group_key })}
              disabled={disabled}
              className={cn(CHIP_PART, "gap-1 rounded-l-[5px] pr-1.5", isSettings ? cn(TALL_TOUCH, "pl-3") : cn(BORDER_TOUCH, "pl-3.5"))}
            >
              {name}
              {on < members.length && (
                <span className="font-semibold tabular-nums text-ink-sub">
                  {on}/{members.length}
                </span>
              )}
              <ChevronDown className="size-4 shrink-0 text-ink-sub" aria-hidden />
            </button>
            <button
              type="button"
              aria-label={`${name} 빼기`}
              onClick={() => setGroup(row.group_key, false)}
              disabled={disabled}
              className={cn(
                CHIP_PART,
                "w-11 shrink-0 justify-center rounded-r-[5px] border-l",
                isSettings ? cn(TALL_TOUCH, "border-line-strong") : cn(BORDER_TOUCH, "border-main/30"),
              )}
            >
              <X className="size-4 text-ink-sub" aria-hidden />
            </button>
          </li>
        );
      })}
      {chipItems.map((item) => (
        <li key={item.id}>
          <button
            type="button"
            aria-label={`${item.name} 빼기`}
            onClick={() => onChange({ items: items.filter((other) => other.id !== item.id), groups })}
            disabled={disabled}
            className={cn(
              "relative flex items-center rounded-sm border text-left outline-none active:bg-muted disabled:opacity-50",
              isSettings ? cn(SETTINGS_CHIP, TALL_TOUCH, "gap-2 py-1 pr-2.5 pl-3") : cn(ONBOARDING_CHIP, "gap-1.5 pr-3 pl-3.5"),
              FOCUS,
            )}
          >
            {item.name}
            <X className="size-4 shrink-0 text-ink-sub" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <>
      {isSettings ? chips : search}
      {isSettings ? search : chips}
      {/* 검색 부품은 결과가 없을 때도 아래에 8px 빈칸이 있다. 그만큼 줄여 시안과 맞춘다 */}
      <div className={cn("mt-2.5 mb-2.5 flex flex-col gap-1", !isSettings && "mx-1")}>
        <p aria-hidden className={LABEL}>
          {GRID_LABEL}
        </p>
        <p className="text-[13px] leading-normal break-keep text-ink-sub">{EXCLUDED_NOTICE}</p>
      </div>
      <IngredientPhotoGrid<string>
        label={GRID_LABEL}
        items={GRID_ITEMS}
        checked={checkedCells}
        onToggle={(key, checked) => {
          if (key === "seafood") openSheet({ kind: "seafood" });
          else setGroup(key, checked);
        }}
        disabled={disabled}
      />

      <Drawer open={sheetOpen && !covered} onOpenChange={setSheetOpen}>
        <DrawerContent className="mx-auto max-w-[480px] pb-[env(safe-area-inset-bottom)]">
          <div className="flex min-h-0 flex-1 flex-col text-ink">
            {sheet?.kind === "seafood" && (
              <>
                <DrawerTitle className="shrink-0 px-4 pt-4 text-[17px] font-bold">해산물</DrawerTitle>
                <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-4">
                  <IngredientChecklist<string>
                    label="해산물 전체"
                    items={[{ id: "seafood", name: "해산물 전체" }]}
                    checked={checkedKeys}
                    onToggle={setGroup}
                    disabled={disabled}
                    columns={1}
                  />
                  {/* 전체를 고르면 모두 든 것이라 체크해 두고 누를 수 없게 한다 */}
                  <IngredientChecklist<string>
                    label="해산물 종류"
                    items={PART_ITEMS}
                    checked={checkedKeys.has("seafood") ? new Set<string>(SEAFOOD_PARTS) : checkedKeys}
                    onToggle={setGroup}
                    disabled={disabled || checkedKeys.has("seafood")}
                    columns={1}
                  />
                </div>
              </>
            )}
            {sheet?.kind === "members" && (
              <MemberList
                groupKey={sheet.key}
                members={membersByKey.get(sheet.key) ?? []}
                excluded={excluded}
                onToggle={(id, on) => onChange({ items, groups: toggleMember(groups, sheet.key, id, on) })}
                disabled={disabled}
              />
            )}
            <div className="flex shrink-0 flex-col border-t border-line-strong px-4 py-3">
              <Button type="button" variant="main" size="cta" onClick={() => setSheetOpen(false)}>
                완료
              </Button>
            </div>
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}

const ONBOARDING_CHIP = "h-11 border-main bg-main-tint text-sm font-bold text-ink";
const SETTINGS_CHIP = "min-h-8.5 border-line-strong bg-background text-sm font-semibold";
// 재료 설정의 칩은 34px이고 누르는 곳은 위아래로 5px씩 넓혀 44px이다 (DESIGN.md 5장)
const TALL_TOUCH = "before:absolute before:-inset-y-[5px] before:inset-x-0";
// 온보딩의 묶음 칩은 테두리까지 44px이라, 안의 버튼이 테두리 자리도 받게 1px씩 넓힌다
const BORDER_TOUCH = "before:absolute before:-inset-y-px before:inset-x-0";
// 묶음 칩의 두 버튼 (이름, ×)
const CHIP_PART = "relative flex items-center outline-none focus-visible:ring-2 focus-visible:ring-main active:bg-muted";

// 고른 묶음에 든 재료. 체크를 풀면 그 재료는 이 묶음 때문에 빠지지는 않는다
function MemberList({
  groupKey,
  members,
  excluded,
  onToggle,
  disabled,
}: {
  groupKey: string;
  members: readonly SelectedIngredient[];
  excluded: ExcludedSelection;
  onToggle: (id: number, on: boolean) => void;
  disabled: boolean;
}) {
  const off = excluded.groups.find((row) => row.group_key === groupKey)?.off_ingredient_ids ?? [];
  const checked = new Set(members.map(({ id }) => id).filter((id) => !off.includes(id)));
  const still = stillExcluded(excluded, groupKey, members);
  const title = `${getExcludedGroup(groupKey)?.name} 제외 재료`;

  return (
    <>
      <div className="flex shrink-0 items-baseline justify-between gap-3 px-4 pt-4">
        <DrawerTitle className="text-[17px] font-bold">{title}</DrawerTitle>
        <p className="shrink-0 text-[13px] font-bold tabular-nums text-main">{checked.size}개 선택</p>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <IngredientChecklist label={title} items={members} checked={checked} onToggle={onToggle} disabled={disabled} />
      </div>
      {/* 껐는데도 빠지는 까닭. 알려 주지 않으면 끈 재료가 든 레시피가 왜 안 나오는지 알 수 없다 */}
      <p role="status" className="shrink-0 px-4 text-[13px] break-keep text-ink-sub not-empty:pb-3">
        {still.length > 0 && `다른 선택으로 계속 제외: ${still.map(({ name }) => name).join(", ")}`}
      </p>
    </>
  );
}
