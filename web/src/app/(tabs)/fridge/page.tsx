import Link from "next/link";
import { Suspense } from "react";
import { io } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export default function FridgePage() {
  return <div className="px-5 py-6">
    <h1 className="mb-5 text-2xl font-bold">내 냉장고</h1>
    <Suspense fallback={<p className="text-base text-muted-foreground">불러오는 중</p>}>
      <InventoryList />
    </Suspense>
  </div>;
}

async function InventoryList() {
  await io();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=%2Ffridge");
  const { data, error } = await supabase.from("inventory")
    .select("id, quantity, unit, expires_at, ingredient:ingredients(name)")
    .eq("user_id", user.id).eq("status", "active")
    .order("expires_at", { ascending: true, nullsFirst: false }).order("id");
  if (error) throw new Error("냉장고 목록 조회 실패", { cause: error });
  if (!data?.length) return <div className="space-y-4">
    <p className="text-base text-muted-foreground">등록된 재료 없음</p>
    <Link href="/add" className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 font-semibold text-primary-foreground">재료 등록</Link>
  </div>;

  return <ul className="divide-y divide-border border-y border-border">
    {data.map((item) => <li key={item.id} className="flex min-w-0 items-center justify-between gap-4 py-4 text-base">
      <span className="min-w-0 break-words font-medium">{item.ingredient?.name ?? "재료"}</span>
      <span className="shrink-0 text-right tabular-nums">
        {item.quantity}{item.unit}
        <span className="block text-sm text-muted-foreground">{item.expires_at ?? "소비기한 모름"}</span>
      </span>
    </li>)}
  </ul>;
}
