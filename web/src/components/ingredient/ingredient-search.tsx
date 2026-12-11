"use client";

import { useId, useMemo, useState } from "react";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import {
  searchIngredients,
  type DictionaryAlias,
  type DictionaryIngredient,
  type SearchResult,
} from "./search-ingredients";

export type { DictionaryAlias, DictionaryIngredient };
/** 골랐을 때 넘기는 값 */
export type SelectedIngredient = { id: number; name: string };

export type IngredientSearchProps = {
  /** 사전 전체. Layer 1은 100개 안팎이라 화면에서 한 번 받아 넘기고, 여기서 거른다 */
  ingredients: readonly DictionaryIngredient[];
  aliases: readonly DictionaryAlias[];
  onSelect: (ingredient: SelectedIngredient) => void;
  /** 입력 칸 위에 보이는 이름 */
  label?: string;
};

/**
 * 재료 검색 입력. 표준 이름과 별명에서 부분 일치로 찾고, 고르면 재료 번호와 이름을 넘긴다.
 * 결과는 팝업이 아니라 입력 칸 바로 아래에 붙여서 보여 준다 (휴대폰 키보드에 덜 가린다).
 */
export function IngredientSearch({
  ingredients,
  aliases,
  onSelect,
  label = "재료 이름",
}: IngredientSearchProps) {
  const inputId = useId();
  const [query, setQuery] = useState("");
  const results = useMemo(
    () => searchIngredients(query, ingredients, aliases),
    [query, ingredients, aliases],
  );
  const hasQuery = query.trim() !== "";

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={inputId} className="text-sm font-medium">
        {label}
      </label>
      <Combobox<SearchResult>
        inline
        open
        items={results}
        filter={null}
        inputValue={query}
        onInputValueChange={setQuery}
        itemToStringLabel={(item) => item.name}
        isItemEqualToValue={(a, b) => a.id === b.id}
        onValueChange={(item) => {
          if (item) onSelect({ id: item.id, name: item.name });
        }}
      >
        <ComboboxInput
          id={inputId}
          showTrigger={false}
          autoComplete="off"
          enterKeyHint="search"
          className="h-11 w-full"
          // 키보드가 올라와도 결과가 보이게, 칸을 화면 위쪽으로 올린다
          onFocus={(e) =>
            e.currentTarget.scrollIntoView({ block: "start", behavior: "smooth" })
          }
          style={{ scrollMarginTop: "1rem" }}
        />
        {hasQuery && (
          <ComboboxList className="max-h-none p-0">
            {(item: SearchResult) => (
              <ComboboxItem
                key={item.id}
                value={item}
                className="min-h-11 text-base"
              >
                {item.matchedAlias ? (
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
          {hasQuery ? "사전에 없는 재료" : null}
        </ComboboxEmpty>
      </Combobox>
    </div>
  );
}
