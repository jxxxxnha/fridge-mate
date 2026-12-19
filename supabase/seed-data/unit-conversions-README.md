# 단위 환산표 샘플

`unit_conversions.csv`는 `ingredient_unit_conversions` 표의 초기 데이터 48행이다. `ingredient_name`은 `ingredients.csv`의 `name`과 정확히 일치하며 DB 칸이 아니다. DATA-6은 적재할 때 이 이름으로 `ingredients.id`를 찾아 `ingredient_id`에 넣는다. 나머지 `unit`, `amount`, `base_unit`은 DB 칸과 같다. `id`는 DB가 만든다. `amount`는 `unit` 1단위당 `base_unit`의 양이다. 모든 값은 크기와 제품에 따라 달라지는 **대략적인 기준값**이다.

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
| 대파 1단 | 210g | [설계 문서 6-2](../../docs/설계_문서.md)의 1단≈3대와 위 1대≈70g을 합쳐 3×70g. 단 크기에 따라 달라지는 근삿값 |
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

## DATA-11 전체 레시피 기준 확장

DATA-5의 20개 재료·21행에 대파 1단 환산 1행과 주재료 25개·26행을 추가해 총 **45개 재료·48행**이다. `sauce` 분류, 팩·봉 같은 포장 단위, 현재 단위 바꾸기 함수에서 받지 않는 `알`·`줄기` 등은 넣지 않았다. 아래 식약처 레시피 번호는 [DATA-7 전체 분리 결과 PR](https://github.com/jxxxxnha/fridge-mate/pull/185)의 `source_id`다. 한 원문에 g과 개·장 등이 함께 있는 값에서 1단위 환산량을 계산했다. 크기와 손질 상태에 따라 값이 달라지므로 아래 수치는 해당 원문의 **대략적인 기준값**이며, 같은 재료의 다른 원문과 차이가 있으면 대표 사례를 명시했다.

| 추가 재료·단위 | 환산량 | 근거와 계산 |
|---|---:|---|
| 사과 1개 | 150g | 식약처 #32 `사과 50g(1/3개)` → 150g. #33의 `30g(1/5개)`도 같음 |
| 청양고추 1개 | 10g | 식약처 #18 `5g(1/2개)` → 10g. #36·#74도 같음 |
| 표고버섯 1개 | 10g | 식약처 #114 `20g(2개)` → 10g |
| 표고버섯 1장 | 10g | 식약처 #33 `20g(2장)` → 10g. #38도 같음 |
| 가지 1개 | 100g | 식약처 #202 `100g(1개)` → 100g. #210의 `20g(1/5개)`도 같음 |
| 양상추 1장 | 35g | 식약처 #77 `70g(2장)` → 35g. #87도 같음 |
| 오렌지 1개 | 200g | 식약처 #108 `100g(1/2개)` → 200g |
| 연두부 1모 | 100g | 식약처 #28 `75g(3/4모)` → 100g. 작은 모 기준 |
| 청경채 1개 | 20g | 식약처 #38 `20g(1개)` → 20g |
| 키위 1개 | 60g | 식약처 #77 `60g(1개)` → 60g |
| 딸기 1개 | 10g | 식약처 #87 `70g(7개)` → 10g |
| 베이컨 1장 | 10g | 식약처 #127 `30g(3장)` → 10g. #165의 `80g(8장)`도 같음 |
| 소시지 1개 | 30g | 식약처 #127 `30g(1개)` → 30g. 제품 크기에 따라 다름 |
| 칵테일새우 1마리 | 4g | 식약처 #28 `20g(5마리)` → 4g. 일반 새우와 별도 |
| 고구마 1개 | 140g | 식약처 #40 `70g(1/2개)` → 140g |
| 케일 1장 | 5g | 식약처 #85 `15g(3장)` → 5g |
| 메추리알 1개 | 10g | 식약처 #87 `30g(3개)` → 10g |
| 순두부 1모 | 240g | 식약처 #140 `80g(1/3모)` → 240g. 연두부와 별도 |
| 쪽파 1개 | 10g | 식약처 #159 `10g(1개)` → 10g |
| 배 1개 | 320g | 식약처 #162 `80g(1/4개)` → 320g |
| 양송이버섯 1개 | 20g | 식약처 #193 `60g(3개)` → 20g |
| 아스파라거스 1개 | 45g | 식약처 #777 `15g(1/3개)` → 45g |
| 레몬 1개 | 58g | [USDA 영양가 표 9, #312](https://www.ars.usda.gov/is/np/NutritiveValueofFoods/NutritiveValueofFoods.pdf#page=38): 껍질을 제외한 레몬 1개 58g |
| 아보카도 1개 | 140g | [USDA 영양가 표 9, #278](https://www.ars.usda.gov/is/np/NutritiveValueofFoods/NutritiveValueofFoods.pdf#page=36): 캘리포니아산 껍질·씨 제거 후 1/5개가 28g → 140g |
| 상추 1장 | 10g | [USDA 영양가 표 9, #1125](https://www.ars.usda.gov/is/np/NutritiveValueofFoods/NutritiveValueofFoods.pdf#page=87): 잎상추 1장 10g |
| 건표고버섯 1개 | 4g | [USDA 영양가 표 9, #1133](https://www.ars.usda.gov/is/np/NutritiveValueofFoods/NutritiveValueofFoods.pdf#page=87): 말린 표고버섯 1개 4g |

배추·양배추·단호박·마는 레시피에 나온 조각 크기를 1개로 환산하면 일반적인 통재료의 무게를 과소평가할 수 있어 제외했다. 레몬 58g은 껍질을 제외한 무게이고, 아보카도 140g은 껍질과 씨를 제외한 무게다. 통째로 등록한 재고의 무게와 비교할 때 이 차이를 고려해야 한다.

DATA-11의 CSV 변경분은 아직 `seed.sql`에 반영되지 않았다. DATA-12에서 시드를 다시 만들기 전까지 DB 초기 데이터에는 기존 환산 21행만 들어간다.

## 전체 레시피 환산 불가 비율

`python3 scripts/audit_recipe_conversion_coverage.py --recipes DATA-7결과.json`으로 [DATA-7 최종 결과](https://github.com/jxxxxnha/fridge-mate/pull/185) 1,156건을 검사했다. DATA-8의 `recipe-ingredient-map.csv`로 표준 이름에 연결한 뒤, 사전 분류가 `sauce`가 아니고 수량·단위가 있는 재료 행을 주재료로 세었다. 같은 재료가 여러 레시피에 나오면 각 행을 센다. 분모는 이 중 단위가 `g`·`ml`가 아니어서 환산이 필요한 행이다. `kg`·`L`와 큰술·작은술·컵은 코드의 고정 환산이 있으므로 성공으로 세고, 나머지는 `unit_conversions.csv`에 재료·단위 조합이 있어야 성공이다. `팩`·`봉`처럼 정책상 환산하지 않는 단위도 환산 불가로 센다.

기존 52행 환산표로 측정했을 때 전체 1,156건에서 사전에 연결된 수량·단위 있는 주재료는 7,113행, 환산이 필요한 주재료는 575행, 환산 불가는 94행(16.35%)이었다. 통재료 4행을 제외한 현재 48행 환산표의 비율은 입력 원본이 로컬에 없어 재계산하지 못했다. 사전에 연결되지 않아 조미료 여부를 판단할 수 없는 비중량 재료 161행은 이 비율에서 제외하고 별도로 보고한다. 따라서 이 비율은 전체 레시피를 검사했지만, **사전에 연결된 주재료에 한정한 값**이다. DATA-8 연결표나 DATA-7 결과가 바뀌면 다시 계산해야 한다.
