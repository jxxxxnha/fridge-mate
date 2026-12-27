import { Suspense } from "react";
import { redirect } from "next/navigation";
import { io } from "next/cache";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { RetryButton } from "@/components/retry-button";
import { readShoppingList } from "@/lib/shopping-list";
import { shoppingPath, toShoppingOrigin } from "@/lib/shopping-path";
import { createClient } from "@/lib/supabase/server";
import { ShoppingList } from "./shopping-list";
import { RecommendationsLoading, ShoppingRecommendations } from "./shopping-recommendations";
import { Notice, ShoppingScreen } from "./shopping-screen";

// 장보기 (시안 v7 02-5). 내 냉장고의 [장보기]와 홈의 "장보기 목록" 포스트잇에서 온다.
// 위는 사용자가 담은 장보기 목록, 아래는 지금 냉장고에 하나만 더 사면 요리가 늘어나는 재료다.
// 목록을 먼저 보여 주고, 오래 걸리는 추천은 따로 불러온다
export default function ShoppingPage({ searchParams }: PageProps<"/shopping">) {
  return (
    <ShoppingScreen>
      <Suspense fallback={<p className="px-4 pt-3 text-ink-sub">불러오는 중</p>}>
        <Shopping searchParams={searchParams} />
      </Suspense>
    </ShoppingScreen>
  );
}

async function Shopping({ searchParams }: Pick<PageProps<"/shopping">, "searchParams">) {
  // 미리 그릴 때 아래 로그인 확인 요청이 끊기지 않게 실제 요청이 왔을 때만 실행한다 (냉장고 목록과 같은 처리)
  await io();
  const from = toShoppingOrigin((await searchParams).from);
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (isAuthRetryableFetchError(error)) {
    console.error("장보기: 인증 서버 일시 장애", error.status);
    return <Notice className="px-4" message="불러오지 못함" action={<RetryButton />} />;
  }
  if (!user) redirect(`/login?${new URLSearchParams({ next: shoppingPath(from) })}`);

  const items = await readShoppingList(supabase, user.id);
  return (
    <div className="flex flex-col gap-7 px-4 pt-2 pb-8">
      {items ? (
        <ShoppingList items={items} from={from} />
      ) : (
        <section aria-label="장보기 목록">
          <h2 className="text-[17px] font-extrabold">장보기 목록</h2>
          <Notice message="불러오지 못함" action={<RetryButton />} />
        </section>
      )}
      <section aria-labelledby="recommendations-heading">
        <h2 id="recommendations-heading" className="text-[17px] font-extrabold">
          장보기 추천
        </h2>
        <Suspense fallback={<RecommendationsLoading />}>
          <ShoppingRecommendations userId={user.id} listedIds={(items ?? []).map(({ ingredientId }) => ingredientId)} from={from} />
        </Suspense>
      </section>
    </div>
  );
}
