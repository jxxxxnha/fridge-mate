import { Suspense } from "react";
import Link from "next/link";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { FlowScreen } from "@/components/flow-screen";
import { RetryButton } from "@/components/retry-button";
import { buttonVariants } from "@/components/ui/button";
import { getTodayKST } from "@/lib/expiry";
import { parseRecognitionResult } from "@/lib/recognition-result";
import { transformRecognition } from "@/lib/recognition-transform";
import { recognitionDateKST, REVIEW_TITLE } from "@/lib/review-draft";
import { isSourceType } from "@/lib/source-type";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { ReviewForm } from "./review-form";

// 인식 결과 확인 화면 (ADD-5, 시안 07-2): /add/review/[인식 기록 번호]
// 서버가 인식 기록(recognitions)의 AI 원본을 다시 읽어서 분석 요청(ADD-4)과 같은 변환 함수로 바꿔 보여 준다 (결정 로그 L1-11).
// 그래서 새로고침해도 결과가 남는다. 화면에서 고친 내용은 화면 안에서만 들고 있어서 새로고침하면 사라진다.
// AI 원본은 화면에 넘기지 않는다 (설계 문서 4장 영수증 등록 흐름 8번).
export default function ReviewPage({ params }: PageProps<"/add/review/[id]">) {
  return (
    // 인식 기록은 요청 때 DB에서 읽으므로 Suspense로 감싼다 (Cache Components)
    <Suspense
      fallback={
        <FlowScreen title={REVIEW_TITLE} fallback="/add">
          <p className="px-5 text-ink-sub">불러오는 중</p>
        </FlowScreen>
      }
    >
      <Review params={params} />
    </Suspense>
  );
}

// 원인 + 다음 행동 (DESIGN.md 2장). 다음 행동은 버튼(링크)으로 준다
function Notice({ message, action }: { message: string; action: React.ReactNode }) {
  return (
    <FlowScreen title={REVIEW_TITLE} fallback="/add">
      <div className="flex items-center justify-between gap-3 px-5 py-2">
        <p role="status">{message}</p>
        {action}
      </div>
    </FlowScreen>
  );
}

const linkButton = cn(buttonVariants({ variant: "sub", size: "cta" }), "h-11 shrink-0");

async function Review({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const recognitionId = Number(id);
  const notFound = (
    <Notice
      message="기록 없음"
      action={
        <Link href="/add" className={linkButton}>
          등록 방식 선택
        </Link>
      }
    />
  );
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(recognitionId) || recognitionId <= 0) return notFound;

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  // 인증 서버의 5xx나 네트워크 장애는 로그인 문제가 아니라 잠깐의 장애다 (분석 요청·저장과 같은 기준)
  if (isAuthRetryableFetchError(authError)) {
    console.error("확인 화면: 인증 서버 일시 장애", authError.status);
    return <Notice message="불러오지 못함" action={<RetryButton />} />;
  }
  if (!user) {
    return (
      <Notice
        message="로그인 필요"
        action={
          <Link href={`/login?next=${encodeURIComponent(`/add/review/${recognitionId}`)}`} className={linkButton}>
            로그인
          </Link>
        }
      />
    );
  }

  // RLS 때문에 남의 기록은 보이지 않아 "기록 없음"이 된다.
  // 품목(recognition_items)이 있으면 이미 저장한 기록이다 (저장 함수 save_recognition과 같은 기준)
  const [recognition, savedItems] = await Promise.all([
    supabase
      .from("recognitions")
      .select("source_type, image_path, ai_result, created_at")
      .eq("id", recognitionId)
      .maybeSingle(),
    supabase.from("recognition_items").select("id").eq("recognition_id", recognitionId).limit(1),
  ]);
  if (recognition.error || savedItems.error) {
    console.error("확인 화면: 인식 기록 읽기 실패", recognition.error ?? savedItems.error);
    return <Notice message="불러오지 못함" action={<RetryButton />} />;
  }
  if (!recognition.data) return notFound;

  const { source_type: sourceType, ai_result: aiResult, created_at: createdAt } = recognition.data;
  if (!isSourceType(sourceType)) return notFound;

  // 뒤로 가기나 새로고침으로 저장한 기록을 다시 열었을 때. 다시 저장하지 않게 목록을 보여 주지 않는다
  if (savedItems.data.length > 0) {
    return (
      <Notice
        message="저장됨"
        action={
          <Link href="/fridge" className={linkButton}>
            냉장고
          </Link>
        }
      />
    );
  }

  const parsed = parseRecognitionResult(aiResult, sourceType);
  if (!parsed.ok) {
    // 분석 요청이 검사를 통과한 결과만 저장하므로 보통은 오지 않는다
    console.error("확인 화면: 저장된 AI 원본이 양식에 맞지 않음 -", parsed.reason);
    return <Notice message="불러오지 못함" action={<RetryButton />} />;
  }

  // 사전은 Layer 1 기준 100개 남짓이라 한 번에 읽는다. 편집(재료 고르기, 소비기한 다시 계산)에도 쓴다
  const [ingredients, aliases] = await Promise.all([
    supabase
      .from("ingredients")
      .select(
        "id, name, default_unit, storage_type, shelf_life_fridge_days, shelf_life_freezer_days, shelf_life_room_days, owner_id, ingredient_unit_conversions(unit, amount, base_unit)",
      )
      .order("name"),
    supabase.from("ingredient_aliases").select("ingredient_id, alias"),
  ]);
  if (ingredients.error || aliases.error) {
    console.error("확인 화면: 사전 읽기 실패", ingredients.error ?? aliases.error);
    return <Notice message="불러오지 못함" action={<RetryButton />} />;
  }

  // 구매일이 없을 때(사진, 구매일을 못 읽은 영수증) 산 날로 쓰는 날짜는 인식 기록을 만든 날(한국 날짜)이다.
  // 화면을 연 날을 쓰면 다음 날 다시 열 때마다 산 날과 추정 소비기한이 하루씩 밀린다.
  // 분석 요청(ADD-4)도 분석한 날을 썼으므로 그때 화면에 넘긴 값과 같다. 영수증 구매일이 있으면 그 날짜가 먼저다
  const recognitionDate = recognitionDateKST(createdAt) ?? getTodayKST();
  const { items } = transformRecognition(
    parsed.result,
    // 사용자가 추가한 재료는 자동으로 고르지 않는다. 검색해서 고를 수는 있다 (#303)
    ingredients.data.filter((ing) => ing.owner_id === null),
    aliases.data,
    recognitionDate,
  );
  if (items.length === 0) {
    return (
      <Notice
        message="등록할 품목 없음"
        action={
          <Link href="/add" className={linkButton}>
            등록 방식 선택
          </Link>
        }
      />
    );
  }

  return (
    <ReviewForm
      recognitionId={recognitionId}
      sourceType={sourceType}
      storeName={parsed.result.store_name}
      purchasedAt={parsed.result.purchased_at}
      defaultPurchasedAt={parsed.result.purchased_at ?? recognitionDate}
      items={items}
      fallback={parsed.result.fallback}
      // [다시 시도]가 같은 사진으로 다시 분석할 때만 쓴다
      photoPath={parsed.result.fallback ? recognition.data.image_path : null}
      // 음식인데 "음식 아님"으로 잘못 빠졌는지 볼 수 있게 이름을 넘긴다. AI 원본 나머지는 넘기지 않는다
      nonFoodNames={parsed.result.items.filter((item) => !item.is_food).map((item) => item.raw_name)}
      ingredients={ingredients.data}
      aliases={aliases.data}
    />
  );
}
