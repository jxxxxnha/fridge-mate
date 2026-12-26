"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { LoaderCircle, Search, X } from "lucide-react";
import { FIELD } from "@/components/form-styles";
import { Input } from "@/components/ui/input";
import { MAX_QUERY_LENGTH, recipeSearchQuery } from "@/lib/recipe-search";
import { recipesPath } from "@/lib/recipes-path";
import { cn } from "@/lib/utils";

const ICON_CLASS = "pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-ink-sub";

// 레시피 검색 칸. 모양은 내 냉장고 목록의 재료 검색(fridge-list.tsx)과 같다.
// 검색은 레시피 재료를 모두 읽어서, 글자를 칠 때마다 찾지 않고 키보드의 [검색]을 눌렀을 때 한 번만 찾는다.
// 검색어는 주소(?q=)에 둔다. 레시피 상세를 봤다가 뒤로 오면 검색어와 결과가 그대로다
export function RecipeSearch() {
  const router = useRouter();
  const applied = recipeSearchQuery(useSearchParams().get("q")) ?? "";
  const [text, setText] = useState(applied);
  const [lastApplied, setLastApplied] = useState(applied);
  const [isPending, startTransition] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);
  // 이 칸에서 열어 달라고 했고 아직 뜨지 않은 검색어
  const [requested, setRequested] = useState<string | null>(null);

  // 뒤로 가기나 레시피 탭으로 주소가 바뀌면 칸의 글자도 맞춘다. 화면이 바뀌어도 상태가 남아 있어서 직접 맞춰야 한다.
  // 이 칸에서 연 검색이 뜬 것이면 그대로 둔다. 기다리는 동안 새로 친 글자가 지워지지 않게 한다
  if (applied !== lastApplied) {
    setLastApplied(applied);
    setRequested(null);
    if (applied !== requested) setText(applied);
  }

  function open(query: string) {
    // 찾는 동안 같은 검색어로 또 누르면 다시 찾지 않는다
    if (isPending && requested === query) return;
    setRequested(query);
    startTransition(() => router.push(recipesPath({ query })));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const query = recipeSearchQuery(text) ?? "";
    // 키보드를 내려 결과가 보이게 한다
    inputRef.current?.blur();
    setText(query);
    if (query !== applied || isPending) open(query);
  }

  function clear() {
    setText("");
    inputRef.current?.focus();
    if (applied !== "" || isPending) open("");
  }

  return (
    <form role="search" onSubmit={submit} className="px-5 pb-3">
      <div className="relative">
        {isPending ? (
          <LoaderCircle aria-hidden className={cn(ICON_CLASS, "motion-safe:animate-spin")} strokeWidth={1.8} />
        ) : (
          <Search aria-hidden className={ICON_CLASS} strokeWidth={1.8} />
        )}
        <Input
          ref={inputRef}
          type="text"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          maxLength={MAX_QUERY_LENGTH}
          aria-label="레시피 이름이나 재료 검색"
          placeholder="레시피 이름이나 재료 검색"
          value={text}
          onChange={(event) => setText(event.target.value)}
          className={cn(FIELD, "pr-11 pl-11 font-medium placeholder:text-ink-muted")}
        />
        {text !== "" && (
          <button
            type="button"
            aria-label="검색어 지우기"
            onClick={clear}
            className="absolute top-0 right-0 flex size-11 items-center justify-center rounded-sm text-ink-sub active:bg-muted"
          >
            <X aria-hidden className="size-5" />
          </button>
        )}
      </div>
    </form>
  );
}

/** 주소를 읽기 전에 칸 자리에 두는 같은 크기의 빈 칸 */
export function RecipeSearchFallback() {
  return (
    <div aria-hidden className="px-5 pb-3">
      <div className={cn(FIELD, "relative border")}>
        <Search className={ICON_CLASS} strokeWidth={1.8} />
      </div>
    </div>
  );
}
