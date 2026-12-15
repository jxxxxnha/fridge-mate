# 단위 환산표 샘플

`unit_conversions.csv`는 `ingredient_unit_conversions` 표의 초기 데이터 21행이다. `ingredient_name`은 `ingredients.csv`의 `name`과 정확히 일치하며 DB 칸이 아니다. DATA-6은 적재할 때 이 이름으로 `ingredients.id`를 찾아 `ingredient_id`에 넣는다. 나머지 `unit`, `amount`, `base_unit`은 DB 칸과 같다. `id`는 DB가 만든다. `amount`는 `unit` 1단위당 `base_unit`의 양이다. 모든 값은 크기와 제품에 따라 달라지는 **대략적인 기준값**이다.

샘플 레시피 50개의 필수 재료 중 비중량 단위로 나온 조합 10개를 모두 넣고, 사전에 있는 주재료 10개 조합을 더했다. 대파는 사전 기본 단위가 `개`라서, 냉장고에 `개`로 들어간 대파도 바꿀 수 있게 `대파 1개`를 `대파 1대`와 같은 값으로 한 줄 더 넣었다. 조미료(`sauce`)와 팩·봉 같은 포장 단위는 제외했다. 큰술·작은술·컵은 설계 문서 6-2에 따라 CALC-2에서 처리한다. 이 파일은 표의 구조나 설계 문서 6장의 데이터 양식을 바꾸지 않는다.

## 수치별 출처

PR 설명에도 아래 각 행의 출처와 기준을 적는다. 인용한 수치는 재료 크기 또는 제품 규격의 예시이며, 품목 전체의 고정 중량을 뜻하지 않는다.

| 재료·단위 | 환산량 | 근거와 적용 기준 |
|---|---:|---|
| 감자 1개 | 100g | [식품안전나라 소금에 절여지는 나의 몸](https://www.foodsafetykorea.go.kr/upload/20170417/20170417053825_1492418305214.pdf), 감자 1개 100g |
| 고추 1개 | 10g | [CookDB 계량 단위 사전](https://cookdb.net/wiki/units/), 청고추·홍고추 각 1개 약 10g. 사전은 둘을 `고추`로 묶음 |
| 깻잎 1장 | 2g | [CookDB 계량 단위 사전](https://cookdb.net/wiki/units/), 1장 약 2g |
| 달걀 1개 | 60g | [식약처 어린이 급식관리지침서](https://www.foodsafetykorea.go.kr/upload/20150804/20150804111802_1438654682476.pdf), 계란 1개 60g |
| 당근 1개 | 200g | [CookDB 계량 단위 사전](https://cookdb.net/wiki/units/), 1개 약 200g |
| 대파 1개 | 70g | 대파 1대와 같은 값. 사전 기본 단위(`개`)로 등록한 대파를 바꾸기 위한 행 |
| 대파 1대 | 70g | [CookDB 계량 단위 사전](https://cookdb.net/wiki/units/), 1대 약 70g |
| 두부 1모 | 300g | [CookDB 계량 단위 사전](https://cookdb.net/wiki/units/), 1모 약 300g. 팩·봉 단위는 넣지 않음 |
| 마늘 1쪽 | 5g | [CookDB 계량 단위 사전](https://cookdb.net/wiki/units/), 1쪽 약 5g |
| 무 1개 | 1500g | [한국물가협회 지역생활물가](https://www.kprc.or.kr/branchConsumerMain.do?area_cd=&item_cd=0030&itemst_cd=0756&itemsub_cd=0010&lcla_cd=0756&mcla_cd=10), 무 1개 중량 1.5kg 정도 |
| 바나나 1개 | 100g | [식품안전나라 삼삼한 밥상Ⅱ](https://www.foodsafetykorea.go.kr/upload/20170417/20170417053825_1492418305244.pdf), 바나나 100g(1개) |
| 방울토마토 1개 | 10g | [식품안전나라 삼삼한 밥상Ⅱ](https://www.foodsafetykorea.go.kr/upload/20170417/20170417053825_1492418305244.pdf), 방울토마토 10g(1개) |
| 브로콜리 1개 | 300g | [한국물가협회 지역생활물가](https://www.kprc.or.kr/branchConsumerMain.do?area_cd=&item_cd=0030&itemst_cd=0756&itemsub_cd=0010&lcla_cd=0756&mcla_cd=10), 1개 중량 300g 내외 |
| 새송이버섯 1개 | 80g | [CookDB 계량 단위 사전](https://cookdb.net/wiki/units/), 1개 약 80g |
| 새우 1마리 | 30g | [부산광역시 수산자원연구소 대하](https://www.busan.go.kr/fisheries/frfishpoint20), 대하 수컷 체중 30g. 샘플 레시피의 `새우(대하, 3마리)`에 적용한 통마리 기준 |
| 애호박 1개 | 300g | [한국물가협회 지역생활물가](https://www.kprc.or.kr/branchConsumerMain.do?area_cd=&item_cd=0030&itemst_cd=0756&itemsub_cd=0010&lcla_cd=0756&mcla_cd=10), 1개 중량 300g 내외 |
| 양파 1개 | 170g | [설계 문서 6-2](../../docs/설계_문서.md), 양파 1개 약 170g 예시 |
| 오이 1개 | 200g | [한국물가협회 지역생활물가](https://www.kprc.or.kr/branchConsumerMain.do?area_cd=&item_cd=0030&itemst_cd=0756&itemsub_cd=0010&lcla_cd=0756&mcla_cd=10), 백오이 1개 중량 200g 내외 |
| 치즈 1장 | 22g | [서울우유 쭈욱 늘어나는 체다치즈](https://www.seoulmilk.co.kr/enterprise/product/product_view.sm?nmNo=10000000000551&page=1&subname=P4), 슬라이스치즈 1매 22g. 레시피의 `치즈 1장`을 슬라이스치즈로 본 값 |
| 토마토 1개 | 150g | [CookDB 계량 단위 사전](https://cookdb.net/wiki/units/), 1개 약 150g |
| 파프리카 1개 | 200g | [한국물가협회 지역생활물가](https://www.kprc.or.kr/branchConsumerMain.do?area_cd=&item_cd=0030&itemst_cd=0756&itemsub_cd=0010&lcla_cd=0756&mcla_cd=10), 1개 중량 200g 내외 |

`새우`는 레시피가 대하를 명시해서 통마리 중량을 썼다. 껍질을 제거한 새우살의 중량과 다르므로, 손질된 새우 재고와 정확히 비교하거나 차감하려면 별도 기준이 필요하다. `치즈` 역시 슬라이스 제품을 기준으로 하므로 다른 치즈 형태에는 이 값을 적용할 수 없다.
