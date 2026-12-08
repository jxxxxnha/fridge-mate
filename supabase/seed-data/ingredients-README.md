# DATA-3 식재료 사전 샘플

`ingredients.csv`는 `ingredients` 표의 `id`를 제외한 칸을 표 이름 그대로 사용한다. `id`는 DB가 만든다. 보관하지 않는 위치의 소비기한은 빈 칸이며, DATA-6 적재 시 SQL `NULL`로 넣는다. `is_basic_seasoning`은 소문자 `true`/`false`다. DATA-2의 `recipe-ingredient-names.json` 126개를 모두 포함하고, 자주 사는 라면·햄을 더해 총 128개다.

소비기한 숫자는 등록 시점부터의 기본 일수다. 공공기관이 공개한 **보관 권장기간**은 제품에 표시된 소비기한과 다르다. 주요 근거는 [식약처 어린이 급식관리지침서](https://www.foodsafetykorea.go.kr/upload/20150804/20150804111802_1438654682476.pdf), [식품안전나라 냉장보관 기간](https://www.foodsafetykorea.go.kr/portal/board/boardDetail.do?bbs_no=bbs001&menu_no=3120&ntctxt_no=21793), [미국 농무부 USDA FoodKeeper 데이터](https://catalog.data.gov/dataset/fsis-foodkeeper-data), [유타주립대 식품보관표](https://extension.usu.edu/preparedness/files/food-storage/food-storage-in-the-home.pdf), [캔자스주립대 상온 보관표](https://extension.usu.edu/tooele/files/Cupboard_Storage-KSU_Ext.pdf)다. `김`은 [일본 농림수산성의 밀봉 실온 보관 안내](https://www.maff.go.jp/j/heya/annai/tusin/attach/pdf/index-27.pdf), `톳나물`은 [샘표 식재료 연구](https://www.sempio.com/research/result/37), `고추냉이`는 [일본 농림수산성의 생뿌리 보관 안내](https://www.maff.go.jp/j/pr/aff/2012/producer01.html)를 적용했다. 건조 가다랑어포·다시마·미역·메밀국수·쌀국수의 90일은 [일본 농림수산성의 건조식품 수개월 이상 보관 안내](https://www.maff.go.jp/j/pr/aff/1909/spe2_01.html)를 **3개월로 보수적으로 수치화한 값**이다. 품목별 직접 시험값은 아니다. `전분`은 FoodKeeper의 옥수수전분 값이므로 전분 종류가 다르면 재검토해야 한다. USDA 공식 다운로드 서버가 자동 요청을 거부해, [공개된 원본 데이터 사본](https://raw.githubusercontent.com/haggman/A4I2026-challenge-2-food-equity/main/data/foodkeeper.json)을 사용했다(SHA-256 `e84caab9d4b603209e31d21d5027c41d29adfecbca7051ff7322e9fb0226c01d`). 사본을 공식 서버 파일과 바이트 단위로 비교하지는 못했다.

CSV의 `shelf_life_source`에는 식약처 표 번호 또는 FoodKeeper 품목 ID를 적었다. 기간이 범위로 제시되면 하한을 일수로 바꿨고, 1주=7일·1개월=30일·1년=365일로 계산했다. `깨`는 FoodKeeper의 참깨 5년을 그대로 쓰지 않고 365일로 낮춰 `기반 보수값`이라고 표시했다. `마요네즈`와 `디존 머스타드`의 값은 **개봉 후 냉장** 기준이다. `토마토`는 익은 뒤 실온, `아보카도`·`배`·`파인애플`은 익은 뒤 냉장 기준이다. 식품유형별 [식약처 소비기한 참고값](https://www.foodsafetykorea.go.kr/portal/board/boardDetail.do?bbs_no=bbs091601&menu_no=3862&ntctxt_no=1093859)은 제조일·제품별 조건이 달라 구매 후 기본 일수로 그대로 옮기지 않았다.

**남은 13개는 아직 근거가 확인되지 않은 `팀 추정`이다.** CSV의 출처 칸은 이 사실을 드러내기 위한 표시이며, 해당 숫자가 검증됐다는 뜻이 아니다. `두유`·`게맛살`은 FoodKeeper에서도 포장지 날짜를 따르라고 한다. 재료 상태와 포장에 따라 기간이 크게 다른 항목도 있다. 품목별 근거를 찾거나 팀이 추정값을 검토하기 전에는 시드 데이터가 완료됐다고 볼 수 없다. 포장지 날짜나 직접 입력한 날짜는 설계 문서 6-3에 따라 기본값보다 우선한다.

근거 미확인 13개: 게맛살, 고사리, 곤약, 두유, 들깨, 들깨가루, 매생이, 미림, 발사믹크림, 생강즙, 쌀뜨물, 조랭이떡, 진미채.

`물`과 `소금`의 권장 보관 위치 소비기한은 빈 칸(`NULL`)이다. [FoodKeeper #413](https://catalog.data.gov/dataset/fsis-foodkeeper-data)와 [식약처 표 2-16](https://www.foodsafetykorea.go.kr/upload/20150804/20150804111802_1438654682476.pdf)이 각각 보관 기간을 **무기한**으로 안내한다. 정수 일수를 요구하는 Issue 조건과 충돌하지만, 사용자가 이 두 품목에 한해 `NULL` 예외를 승인했다. DATA-6 적재 및 소비기한 계산에서 이 예외를 반영해야 한다.

이 샘플은 신선한 재료와 미개봉 제품을 기준으로 한다. 손질·개봉한 재료, 직접 만든 밥·쌀뜨물은 상태에 따라 더 빨리 소비해야 한다. 이름만으로 제품 종류가 모호한 `참치`는 생선으로 보고 냉장 1일을 두었다. 참치 통조림은 별도 제품으로 다룰지 AI팀과 정해야 한다. `두유`는 멸균 제품의 미개봉 실온 보관을 가정했다. 제품에 적힌 보관 방법이 다르면 제품 표시를 따른다.

기본 양념 10개: 간장, 고춧가루, 고추장, 된장, 물, 설탕, 소금, 식용유, 참기름, 후춧가루. 사용자가 검토 후 확정한 목록이다. `물`은 DATA-2에서도 기본 양념으로 합의했다. Issue 메모의 10~15개는 제안이며 필수 개수 조건은 아니다. 이 목록은 온보딩 화면에 그대로 표시되므로 FE 담당자의 길이 확인이 필요하다. 전체 표준 이름은 영수증 인식 사전으로도 쓰이므로 AI팀의 최종 확인이 필요하다.

DATA-2 파일이 같은 브랜치에 들어온 뒤 검증:

```sh
python3 scripts/validate_ingredient_seed.py
```

그 전에는 `--recipe-names`로 DATA-2 브랜치의 `recipe-ingredient-names.json` 경로를 지정할 수 있다. 외부 패키지는 필요하지 않다.
