# DATA-4 식재료 별명 샘플

`aliases.csv`는 `alias,ingredient_name` 두 칸으로 된 별명 샘플이다. `ingredient_name`은 `ingredients.csv`의 `name`과 같은 표준 이름이며 DB 칸이 아니다. DATA-6에서 표준 이름으로 `ingredients.id`를 찾아 `ingredient_aliases.alias`와 `ingredient_aliases.ingredient_id`에 적재한다. `ingredient_aliases.id`는 DB가 만든다. 레시피 데이터에서 합의한 `파` → `대파`, 일반 `홍고추`·`청고추` → `고추`, `크래미` → `게맛살` 기준을 적용했다. 전체 별명 사전은 Layer 2에서 채운다.

식약처 [식품원료 목록의 버섯 검색 결과](https://www.foodsafetykorea.go.kr/portal/safefoodlife/foodMeterial/foodMeterialDB.do?menu_grp=MENUNEW04&menu_no=2968&page=16&query=%EB%B2%84%EC%84%AF&search_type=1)에서 `표고버섯`의 기타명칭 `표고`·`마고`, `팽이버섯`의 기타명칭 `팽나무버섯`을 확인했다. [식품원료 상세 목록](https://www.foodsafetykorea.go.kr/popup/safefoodlife/food/foodRvlv/foodRvlvDetail.do?rvlv_no=814)에서는 `느타리버섯`의 기타명칭 `느타리`를 확인했다. 나머지는 일상 표현과 상품 표기 샘플이며 식약처 이명으로 검증했다고 보지 않는다.

# DATA-2 레시피 50개

`recipes.json`은 식품안전나라 원본 `scripts/output/recipes/`에서 고른 50개다. 각 항목의 레시피 칸은 `recipes` 표와 같은 이름을 쓰고, `ingredients` 배열의 칸은 `recipe_ingredients` 표의 `raw_text`, `quantity`, `unit`, `is_optional`을 따른다. `ingredient_name`은 DATA-3 사전을 만들기 전 연결용 표준 이름이며 DB 칸이 아니다. DATA-6에서 사전 이름을 `ingredient_id`로 연결해야 한다. 원문에 양이 없으면 수량과 단위는 `null`이다.

재료 이름 중복 제거 목록 126개는 `recipe-ingredient-names.json`에 있다. 원본을 다시 받아도 `python3 scripts/prepare_recipe_seed.py`로 두 JSON 파일을 재생성할 수 있다. Windows에서는 `python3` 대신 `py`(또는 `python`)를 쓴다. 사진은 원본 경로를 유지하고 HTTPS 주소로 저장한다.

## 팀 검토 요청

작성자가 아닌 팀원인 DATA-3 담당자가 아래 무작위 추출 10개를 `review-10.md`에서 원본 `RCP_PARTS_DTLS`와 정리 결과를 대조했다. 이후 2960의 파프리카 두 줄을 합친 결과도 다시 확인했다. **10개 모두 맞음으로 확인했다.** PR 설명에 최종 결과를 적는다.

| 식약처 번호 | 레시피 |
|---|---|
| 2960 | 만가닥버섯볶음 |
| 2987 | 두부구이, 버섯소스 |
| 2952 | 바지락 미역국 |
| 137 | 된장 두부찌개 |
| 2975 | 톳나물 두부무침 |
| 2973 | 토마토 채소 계란찜 |
| 2964 | 단호박 마전 |
| 2967 | 소고기 무국 |
| 743 | 매생이조랭이떡국 |
| 715 | 낙지브로콜리볶음 |

## 담당자와 맞출 내용

- DATA-3: 담당자가 `파` → `대파`, 일반 `홍고추`·`청고추` → `고추`, `게살(크래미)` → `게맛살` 기준을 확인했다. 대파와 쪽파는 별도 이름으로 유지한다.
- DATA-3: `물`은 목록에 유지하고, 사전에 등록할 때 `is_basic_seasoning = true`로 표시한다. 추천의 보유 비율과 점수에서 제외하고, 부족한 재료 목록과 온보딩 기본 양념 체크 목록에도 넣지 않는다 (설계 문서 4장).
- DATA-6: `ingredient_name`으로 사전을 연결한다. 한 레시피에 같은 표준 이름이 두 줄이면 원문을 합쳐 보존하고 같은 단위의 수량을 더해 한 줄로 저장한다.
- CALC-2: 담당자와 큰술·작은술·컵을 레시피에 원 단위로 저장하고, 필요한 양을 계산할 때 ml로 환산하기로 정했다. 설계 문서 6-2에 반영했다.
- RECIPE-3: 사진 주소가 `www.foodsafetykorea.go.kr`이므로 화면 이미지 도메인 설정이 필요하다. 50개 모두 HTTP와 HTTPS로 실제 이미지를 받아 해시가 같은 것을 확인하고 HTTPS 주소로 저장했다.

요리 종류(`recipe_type`)별 개수: 반찬 29, 국&찌개 12, 일품 5, 밥 4. 원본의 분류 값을 그대로 사용했다.

PR 설명에 반드시 적을 내용: **큰술·작은술·컵은 레시피 JSON에 원 단위로 저장하고, CALC-2에서 계산할 때 각각 15ml·5ml·200ml로 환산한다.** 설계 문서 6-2도 같은 PR에서 수정했다. 재료 이름 126개, 재료 행 396개, `물`은 기본 양념 취급, 같은 재료 3쌍 병합, 사진 URL 50개의 HTTPS 전환과 내용 대조 결과도 적는다.
