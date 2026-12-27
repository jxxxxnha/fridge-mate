-- 쇼핑앱 주문내역 캡처로 등록한 재료를 저장할 수 있게 한다 (#250)
--
-- 인식 기록의 종류(recognitions.source_type)와 냉장고 재료의 등록 경로(inventory.source)에
-- order_capture를 더한다. 이미 있는 값과 행은 그대로다.
-- 저장 함수 save_recognition은 인식 기록의 종류를 등록 경로에 그대로 옮겨 적어서 고치지 않아도 된다.
--
-- 웹 배포보다 먼저 올린다. 이 값을 모르는 DB에 새 웹이 저장하면 인식 비용만 쓰고 저장에 실패한다.

alter table public.recognitions drop constraint recognitions_source_type_check;
alter table public.recognitions
  add constraint recognitions_source_type_check check (source_type in ('receipt', 'photo', 'order_capture'));

alter table public.inventory drop constraint inventory_source_check;
alter table public.inventory
  add constraint inventory_source_check check (source in ('receipt', 'photo', 'order_capture', 'manual'));
