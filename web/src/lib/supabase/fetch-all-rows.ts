// Supabase(PostgREST)는 한 번에 최대 1000행만 돌려준다 (supabase/config.jsonc의 max_rows, 호스팅 기본값도 1000).
// 넘는 행은 오류 없이 잘린다. 레시피·재료 사전처럼 표 전체를 읽을 때는 이 함수로 나눠 읽는다.

const PAGE_SIZE = 1000;

type QueryError = { message: string };
type PageResult<T> = { data: T[] | null; error: QueryError | null; count?: number | null };

/**
 * 표 전체를 1000행씩 나눠 읽는다. 첫 쪽에서 전체 행 수를 받고, 나머지 쪽은 한 번에 요청한다.
 * page에는 같은 순서가 나오도록 order를 걸고, select에 { count: "exact" }를 넣는다.
 *
 *   fetchAllRows((from, to) =>
 *     supabase.from("recipes").select("id, title", { count: "exact" }).order("id").range(from, to))
 */
export async function fetchAllRows<T>(
  page: (from: number, to: number) => PromiseLike<PageResult<T>>,
): Promise<{ data: T[]; error: null } | { data: null; error: QueryError }> {
  const first = await page(0, PAGE_SIZE - 1);
  if (first.error || !first.data) return { data: null, error: first.error ?? new Error("빈 응답") };
  const total = first.count;
  if (total == null) {
    return { data: null, error: new Error('전체 행 수가 없다. select에 { count: "exact" }를 넣는다') };
  }

  const requests: PromiseLike<PageResult<T>>[] = [];
  for (let from = PAGE_SIZE; from < total; from += PAGE_SIZE) {
    requests.push(page(from, from + PAGE_SIZE - 1));
  }
  const rows = [...first.data];
  for (const result of await Promise.all(requests)) {
    if (result.error || !result.data) return { data: null, error: result.error ?? new Error("빈 응답") };
    rows.push(...result.data);
  }
  // 서버 상한이 PAGE_SIZE보다 작으면 쪽 사이에 빠지는 행이 생긴다. 조용히 넘어가지 않게 오류로 알린다.
  if (rows.length !== total) {
    return { data: null, error: new Error(`읽은 행 수가 전체와 다르다: ${rows.length}/${total}`) };
  }
  return { data: rows, error: null };
}
