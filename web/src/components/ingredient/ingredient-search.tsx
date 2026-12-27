"use client";

import { useId, useMemo, useState, type ReactNode } from "react";
import { Plus, Search } from "lucide-react";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import { InputGroupAddon } from "@/components/ui/input-group";
import { cn } from "@/lib/utils";
import {
  hasSameName,
  searchGroups,
  searchIngredients,
  type DictionaryAlias,
  type DictionaryIngredient,
  type SearchResult,
} from "./search-ingredients";

export type { DictionaryAlias, DictionaryIngredient };
/** 골랐을 때 넘기는 값 */
export type SelectedIngredient = { id: number; name: string };

/** 재료와 같이 찾을 묶음 (못 먹는 재료의 해산물, 유제품 등) */
export type SearchGroup = { key: string; name: string; /** 묶음에 든 재료 수 */ count: number };

export type IngredientSearchProps = {
  /** 사전 전체. Layer 1은 100개 안팎이라 화면에서 한 번 받아 넘기고, 여기서 거른다 */
  ingredients: readonly DictionaryIngredient[];
  aliases: readonly DictionaryAlias[];
  onSelect: (ingredient: SelectedIngredient) => void;
  /** 입력 칸 위에 보이는 이름 */
  label?: string;
  /** 이름의 글자 모양. 시안을 입힌 화면(직접 입력, 온보딩)에서만 넘긴다 */
  labelClassName?: string;
  /** 칸이 비었을 때 보이는 안내 글자. 예로 드는 재료는 사전에 있는 이름으로 쓴다 */
  placeholder?: string;
  /**
   * 고른 뒤 칸을 비울지. 여러 재료를 이어서 고르는 화면(온보딩의 못 먹는 재료)에서 쓴다.
   * 끄면(기본) 고른 재료 이름이 칸에 남는다.
   */
  clearOnSelect?: boolean;
  /** 입력 칸 오른쪽에 붙이는 버튼. 인식 결과 확인에서 재료를 바꾸다 그만두는 [취소]에 쓴다 */
  trailing?: ReactNode;
  /** 처음에 칸에 넣어 둘 글자 */
  defaultQuery?: string;
  /** 나타나자마자 칸에 포커스를 둘지 */
  autoFocus?: boolean;
  /**
   * 사전에 없는 이름을 새로 추가할 때. 넘기면 똑같은 이름이 없을 때 [추가] 버튼을 보여 준다.
   * 비슷한 이름이 나와도 보여 준다. 결과가 하나도 없을 때만 보여 주면 "닭다리"가 있어서 "닭"을 추가할 수 없다.
   */
  onCreate?: (name: string) => void;
  /** 결과가 없을 때 보여 줄 말. 사전에는 있지만 이 화면에서 고를 수 없는 재료일 때 쓴다. null이면 "사전에 없는 재료" */
  emptyText?: (query: string) => string | null;
  /** 재료 위에 같이 보여 줄 묶음. 이름의 일부만 쳐도 나온다 */
  groups?: readonly SearchGroup[];
  onSelectGroup?: (key: string) => void;
};

const NO_GROUPS: readonly SearchGroup[] = [];

/**
 * 재료 검색 입력. 표준 이름과 별명에서 부분 일치로 찾고, 고르면 재료 번호와 이름을 넘긴다.
 * 결과는 팝업이 아니라 입력 칸 바로 아래에 붙여서 보여 준다 (휴대폰 키보드에 덜 가린다).
 */
export function IngredientSearch({
  ingredients,
  aliases,
  onSelect,
  label = "재료 이름",
  labelClassName = "text-sm font-medium",
  placeholder = "예: 두부, 애호박",
  clearOnSelect = false,
  trailing,
  defaultQuery = "",
  autoFocus,
  onCreate,
  emptyText,
  groups = NO_GROUPS,
  onSelectGroup,
}: IngredientSearchProps) {
  const inputId = useId();
  const [query, setQuery] = useState(defaultQuery);
  const results = useMemo<(SearchResult | SearchGroup)[]>(
    () => [...searchGroups(query, groups), ...searchIngredients(query, ingredients, aliases)],
    [query, groups, ingredients, aliases],
  );
  const hasQuery = query.trim() !== "";
  const canCreate = onCreate !== undefined && hasQuery && !hasSameName(query, ingredients, aliases);

  const input = (
    <ComboboxInput
      id={inputId}
      autoFocus={autoFocus}
      showTrigger={false}
      autoComplete="off"
      enterKeyHint="search"
      placeholder={placeholder}
      // 글자는 시안(15px)과 달리 16px이다. 더 작으면 아이폰이 칸을 누를 때 화면을 확대한다 (DESIGN.md 5장)
      className={cn(
        "h-11 w-full rounded-sm border-line-strong bg-background",
        "[&_input]:text-base [&_input]:font-medium [&_input]:text-ink [&_input]:placeholder:text-ink-muted",
        "has-[>[data-align=inline-start]]:[&>input]:pl-3.5",
        // 포커스하면 테두리만 메인 그린 1.5px (테두리 1px + 바깥 0.5px이라 칸 크기는 그대로다)
        "focus-within:border-main! focus-within:ring-[0.5px]! focus-within:ring-main!",
        // 오른쪽에 버튼이 붙으면 칸이 남은 폭만 쓴다
        trailing ? "min-w-0 flex-1" : undefined,
      )}
      // 키보드가 올라와도 결과가 보이게, 칸을 화면 위쪽으로 올린다
      onFocus={(e) => e.currentTarget.scrollIntoView({ block: "start", behavior: "smooth" })}
      style={{ scrollMarginTop: "1rem" }}
    >
      <InputGroupAddon className="pl-3 text-ink-sub">
        <Search aria-hidden className="size-5" strokeWidth={1.8} />
      </InputGroupAddon>
    </ComboboxInput>
  );

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={inputId} className={labelClassName}>
        {label}
      </label>
      <Combobox<SearchResult | SearchGroup>
        inline
        open
        items={results}
        filter={null}
        inputValue={query}
        // 비우는 화면에서는 고를 때 칸에 재료 이름을 채우려는 것을 받지 않는다
        onInputValueChange={(value, details) =>
          setQuery(clearOnSelect && details.reason === "item-press" ? "" : value)
        }
        // 비우는 화면에서는 고른 값을 들고 있지 않는다. 들고 있으면 같은 재료를 빼고 다시 고를 때 반응하지 않는다
        {...(clearOnSelect ? { value: null } : {})}
        itemToStringLabel={(item) => item.name}
        isItemEqualToValue={(a, b) => rowKey(a) === rowKey(b)}
        onValueChange={(item) => {
          if (!item) return;
          if ("key" in item) onSelectGroup?.(item.key);
          else onSelect({ id: item.id, name: item.name });
          if (clearOnSelect) setQuery("");
        }}
      >
        {trailing ? (
          <div className="flex items-center gap-1">
            {input}
            {trailing}
          </div>
        ) : (
          input
        )}
        {hasQuery && (
          <ComboboxList className="max-h-none p-0">
            {(item: SearchResult | SearchGroup) => (
              <ComboboxItem
                key={rowKey(item)}
                value={item}
                className="min-h-11 text-base"
              >
                {"key" in item ? (
                  // 이름이 같은 재료(토마토, 달걀)와 헷갈리지 않게 "전체"와 재료 수를 붙인다
                  <span>
                    {item.name} 전체 <span className="text-ink-sub tabular-nums">{item.count}개</span>
                  </span>
                ) : item.matchedAlias ? (
                  <span>
                    <span className="text-muted-foreground">
                      {item.matchedAlias} →{" "}
                    </span>
                    {item.name}
                  </span>
                ) : (
                  item.name
                )}
              </ComboboxItem>
            )}
          </ComboboxList>
        )}
        {/*
          결과 없음 안내. 화면 읽기 프로그램이 바뀐 걸 읽어 주도록 칸은 늘 두고 글자만 바꾼다.
          shadcn 기본값은 팝업 안에서만 보이게(hidden) 되어 있어서, 입력 칸 아래에 붙인 목록에서는 flex로 바꾼다.
        */}
        <ComboboxEmpty className="flex justify-start px-1.5 py-0 text-base">
          {hasQuery ? (emptyText?.(query) ?? "사전에 없는 재료") : null}
        </ComboboxEmpty>
      </Combobox>
      {canCreate && (
        <button
          type="button"
          onClick={() => onCreate(query.trim())}
          className="flex min-h-11 items-center gap-1.5 rounded-sm px-1.5 text-left text-base font-semibold text-ink outline-none focus-visible:ring-2 focus-visible:ring-main active:bg-ink/5"
        >
          <Plus aria-hidden className="size-5 shrink-0" />
          <span className="min-w-0 break-keep wrap-anywhere">&apos;{query.trim()}&apos; 추가</span>
        </button>
      )}
    </div>
  );
}

// 재료 번호와 묶음 코드는 겹치지 않는다 (숫자와 영문)
function rowKey(row: SearchResult | SearchGroup): number | string {
  return "key" in row ? row.key : row.id;
}
