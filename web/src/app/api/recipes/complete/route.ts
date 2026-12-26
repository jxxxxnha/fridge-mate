import { revalidatePath } from "next/cache";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";

type CompletionItem =
  | { ingredient_id: number; mode: "quantity"; quantity: number; unit: string }
  | { ingredient_id: number; mode: "all" };

type CompletionRequest = { request_id: string; recipe_id: number; ingredients: CompletionItem[] };

function isId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function parseRequest(value: unknown): CompletionRequest | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (typeof input.request_id !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.request_id) ||
    !isId(input.recipe_id) || !Array.isArray(input.ingredients)) return null;

  const seen = new Set<number>();
  const ingredients: CompletionItem[] = [];
  for (const value of input.ingredients) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    const item = value as Record<string, unknown>;
    if (!isId(item.ingredient_id) || seen.has(item.ingredient_id)) return null;
    seen.add(item.ingredient_id);
    if (item.mode === "all" && Object.keys(item).every((key) => ["ingredient_id", "mode"].includes(key))) {
      ingredients.push({ ingredient_id: item.ingredient_id, mode: "all" });
    } else if (item.mode === "quantity" && typeof item.quantity === "number" &&
      Number.isFinite(item.quantity) && item.quantity >= 0 &&
      typeof item.unit === "string" && item.unit.length > 0 && item.unit.length <= 20 &&
      Object.keys(item).every((key) => ["ingredient_id", "mode", "quantity", "unit"].includes(key))) {
      ingredients.push({ ingredient_id: item.ingredient_id, mode: "quantity", quantity: item.quantity, unit: item.unit });
    } else return null;
  }
  return { request_id: input.request_id, recipe_id: input.recipe_id, ingredients };
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (isAuthRetryableFetchError(authError)) {
    console.error("요리 완료: 인증 서버 오류", authError.status);
    return Response.json({ ok: false, reason: "error" }, { status: 500 });
  }
  if (!user) return Response.json({ ok: false, reason: "not_logged_in" }, { status: 401 });

  let input: CompletionRequest | null;
  try {
    input = parseRequest(await request.json());
  } catch {
    input = null;
  }
  if (!input) return Response.json({ ok: false, reason: "bad_request" }, { status: 400 });

  const { data, error } = await supabase.rpc("complete_cooking", {
    p_request_id: input.request_id,
    p_recipe_id: input.recipe_id,
    p_ingredients: input.ingredients as unknown as Json,
  });
  if (error) {
    console.error("요리 완료: RPC 실패", error.code, error.message);
    const status = error.code === "P0002" ? 404 : error.code === "22023" ? 400 : 500;
    return Response.json({ ok: false, reason: status === 404 ? "not_found" : status === 400 ? "bad_request" : "error" }, { status });
  }
  const result = data as { status?: string } | null;
  if (result?.status !== "completed" && result?.status !== "already_completed") {
    console.error("요리 완료: 알 수 없는 RPC 응답", result?.status);
    return Response.json({ ok: false, reason: "error" }, { status: 500 });
  }

  revalidatePath("/fridge", "layout");
  revalidatePath("/recipes");
  revalidatePath(`/recipes/${input.recipe_id}`);
  revalidatePath("/home");
  // 마이페이지의 냉털 성공과 소비 기록 캘린더에 이 요리가 들어간다
  revalidatePath("/my");
  return Response.json({ ok: true, status: result.status }, { headers: { "Cache-Control": "private, no-store" } });
}
