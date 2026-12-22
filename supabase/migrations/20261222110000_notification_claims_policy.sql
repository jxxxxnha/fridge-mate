-- 발송 선점 기록은 발송 작업(service_role)만 쓴다.
-- 규칙이 없어도 아무도 못 읽지만, "규칙 없는 표 없음" 점검(rls_check.sql)에 걸리지 않게 막는 규칙을 적어 둔다 (invite_codes와 같다)
create policy "아무도 못 읽음" on public.notification_delivery_claims
  for select to authenticated
  using (false);
