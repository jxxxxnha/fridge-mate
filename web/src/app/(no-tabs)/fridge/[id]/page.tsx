import { Suspense } from "react";
import Link from "next/link";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { FlowScreen } from "@/components/flow-screen";
import { RetryButton } from "@/components/retry-button";
import { buttonVariants } from "@/components/ui/button";
import { suggestedUnits } from "@/lib/suggested-units";
import { getTodayKST, isStorageType } from "@/lib/expiry";
import { isExpiresSource } from "@/lib/inventory-edit";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { updateInventoryItem } from "./actions";
import { DetailForm } from "./detail-form";

// 재료 상세와 수정 (FRIDGE-2): /fridge/[냉장고 재료 번호]
// 냉장고 목록에서 카드를 누르면 온다. 탭 바가 없고, 뒤로 가기로 목록(보던 탭 그대로)에 돌아간다.
// 남의 재료와 다 먹음·버림 처리한 재료는 "찾을 수 없음"이다.
export default function FridgeDetailPage({ params }: PageProps<"/fridge/[id]">) {
  return (
    // 재료 이름은 사진 옆에 크게 나오므로 위쪽 줄에는 뒤로 가기만 둔다. 홈 바 자리는 아래 고정 바가 비운다
    <FlowScreen fallback="/fridge" className="pb-0">
      {/* 재료는 요청 때 DB에서 읽으므로 Suspense로 감싼다 (Cache Components) */}
      <Suspense fallback={<p className="px-4 text-ink-sub">불러오는 중</p>}>
        <Detail params={params} />
      </Suspense>
    </FlowScreen>
  );
}

const linkButton = cn(buttonVariants({ variant: "sub", size: "cta" }), "h-11");

// 원인 + 다음 행동 (DESIGN.md 2장)
function Notice({ message, action }: { message: string; action: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4">
      <p role="status">{message}</p>
      {action}
    </div>
  );
}

async function Detail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const inventoryId = Number(id);
  const notFound = (
    <Notice
      message="찾을 수 없음"
      action={
        <Link href="/fridge" className={linkButton}>
          냉장고
        </Link>
      }
    />
  );
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(inventoryId) || inventoryId <= 0) return notFound;

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  // 인증 서버의 5xx나 네트워크 장애는 로그인 문제가 아니라 잠깐의 장애다 (확인 화면과 같은 기준)
  if (isAuthRetryableFetchError(authError)) {
    console.error("재료 상세: 인증 서버 일시 장애", authError.status);
    return <Notice message="불러오지 못함" action={<RetryButton />} />;
  }
  if (!user) {
    return (
      <Notice
        message="로그인 필요"
        action={
          <Link href={`/login?next=${encodeURIComponent(`/fridge/${inventoryId}`)}`} className={linkButton}>
            로그인
          </Link>
        }
      />
    );
  }

  // RLS에 더해 user_id로 한 번 더 제한한다. 남의 재료 번호로 들어오면 행이 없어 "찾을 수 없음"이 된다
  const { data: row, error } = await supabase
    .from("inventory")
    .select(
      "id, ingredient_id, quantity, unit, purchased_at, expires_at, expires_source, storage_type, source, created_at, ingredients (name, default_unit, shelf_life_fridge_days, shelf_life_freezer_days, shelf_life_room_days), recognition_items (raw_name)",
    )
    .eq("id", inventoryId)
    .eq("user_id", user.id)
    .eq("status", "active")
    .maybeSingle();
  if (error) {
    console.error("재료 상세: 읽기 실패", error);
    return <Notice message="불러오지 못함" action={<RetryButton />} />;
  }
  if (!row) return notFound;
  if (!isStorageType(row.storage_type)) {
    console.error("재료 상세: 보관 위치 코드가 맞지 않음", row.storage_type);
    return <Notice message="불러오지 못함" action={<RetryButton />} />;
  }

  // 먼저 보여 줄 흔한 단위: 사전 기본 단위 + 환산표 단위 + 지금 단위 (suggested-units.ts)
  const { data: conversions, error: conversionError } = await supabase
    .from("ingredient_unit_conversions")
    .select("unit, amount, base_unit")
    .eq("ingredient_id", row.ingredient_id);
  if (conversionError) {
    console.error("재료 상세: 환산표 읽기 실패", conversionError);
    return <Notice message="불러오지 못함" action={<RetryButton />} />;
  }

  const { name, default_unit: defaultUnit, ...shelfLife } = row.ingredients;
  const units = suggestedUnits(
    defaultUnit,
    conversions.map((item) => item.unit),
    row.unit,
  );

  return (
    <DetailForm
      inventoryId={row.id}
      ingredientId={row.ingredient_id}
      name={name}
      // 오늘은 서버에서 한 번 정해 넘긴다. 화면에서 다시 구하면 자정 무렵 서버와 하루 차이가 날 수 있다
      today={getTodayKST()}
      // 저장한 뒤 다시 들어오면 새 값으로 칸을 채운다
      key={`${row.quantity}-${row.unit}-${row.storage_type}-${row.expires_at}-${row.expires_source}`}
      action={updateInventoryItem.bind(null, row.id)}
      current={{
        quantity: row.quantity,
        unit: row.unit,
        storage_type: row.storage_type,
        purchased_at: row.purchased_at,
        created_at: row.created_at,
        expires_at: row.expires_at,
        expires_source: isExpiresSource(row.expires_source) ? row.expires_source : null,
      }}
      shelfLife={shelfLife}
      units={units}
      unitWeights={conversions}
      source={row.source}
      rawName={row.recognition_items?.raw_name ?? null}
    />
  );
}
