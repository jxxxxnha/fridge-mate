import { Suspense } from "react";
import Link from "next/link";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { BackButton } from "@/components/back-button";
import { RetryButton } from "@/components/retry-button";
import { suggestedUnits } from "@/lib/suggested-units";
import { isStorageType } from "@/lib/expiry";
import { isExpiresSource } from "@/lib/inventory-edit";
import { createClient } from "@/lib/supabase/server";
import { updateInventoryItem } from "./actions";
import { DetailForm } from "./detail-form";

// 재료 상세와 수정 (FRIDGE-2): /fridge/[냉장고 재료 번호]
// 냉장고 목록에서 카드를 누르면 온다. 탭 바가 없고, 뒤로 가기로 목록(보던 탭 그대로)에 돌아간다.
// 남의 재료와 다 먹음·버림 처리한 재료는 "찾을 수 없음"이다.
export default function FridgeDetailPage({ params }: PageProps<"/fridge/[id]">) {
  return (
    <div className="flex flex-1 flex-col">
      {/* 재료는 요청 때 DB에서 읽으므로 Suspense로 감싼다 (Cache Components) */}
      <Suspense
        fallback={
          <>
            <Header title="" />
            <p className="px-4 text-muted-foreground">불러오는 중</p>
          </>
        }
      >
        <Detail params={params} />
      </Suspense>
    </div>
  );
}

function Header({ title }: { title: string }) {
  return (
    <header className="flex h-14 items-center gap-1 px-2">
      <BackButton fallback="/fridge" />
      <h1 className="min-w-0 truncate text-lg font-semibold">{title}</h1>
    </header>
  );
}

const linkButton =
  "flex h-11 shrink-0 items-center rounded-lg border border-border px-4 text-base active:bg-muted";

// 원인 + 다음 행동 (DESIGN.md 2장)
function Notice({ message, action }: { message: string; action: React.ReactNode }) {
  return (
    <>
      <Header title="" />
      <div className="flex items-center justify-between gap-3 px-4">
        <p role="status">{message}</p>
        {action}
      </div>
    </>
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
    .select("unit")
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
    <>
      <Header title={name} />
      <DetailForm
        inventoryId={row.id}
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
        source={row.source}
        rawName={row.recognition_items?.raw_name ?? null}
      />
    </>
  );
}
