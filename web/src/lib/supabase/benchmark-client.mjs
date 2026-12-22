// 성능 측정 스크립트에서 공개 레시피 표만 읽는 연결이다.
import { createClient } from "@supabase/supabase-js";

export function createBenchmarkClient(url, publishableKey) {
  return createClient(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
