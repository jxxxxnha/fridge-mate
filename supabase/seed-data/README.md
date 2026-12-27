# DATA-4 식재료 별명 샘플

## DATA-12 전체 초기 데이터

`all-recipes.json`은 `python3 scripts/prepare_all_recipe_seed.py`로 로컬 식약처 원본 `scripts/output/recipes/`에서 만든 전체 1,156개 레시피 메타데이터다. 재료는 DATA-7의 `all-recipe-ingredients.json`을 사용한다. 기존 50개 샘플 `recipes.json`은 보존한다.

`python3 scripts/build_seed.py`는 DATA-8 식재료·연결표, DATA-9 별명, DATA-11 환산표와 DATA-10의 `recipe-ingredient-embedding-decisions.csv`를 합쳐 `supabase/seed.sql`을 만든다. Windows에서는 `python3` 대신 `python` 또는 `py`를 쓴다. 명시적 연결표를 먼저 적용하고, 그 밖에는 DATA-9 별명 사전의 이름(공백·영문 대소문자 무시)과 DATA-10에서 사람이 확정한 `connect` 결정만 연결한다. `pending`과 사람이 미연결로 확정한 `unmatched`는 연결하지 않으며, 알 수 없는 재료의 `ingredient_id`는 `null`로 남긴다. 원문 `raw_text`는 변경하지 않는다. 미연결 양념 판정은 `recipe-ingredient-unmatched-seasonings.csv`에 기록하고, 시드의 `recipe_name`과 `is_unmatched_seasoning`에 반영한다. 분류하지 않은 이름의 양념 여부는 `null`이다. 제목, 조리 도구, 깨진 글자처럼 재료가 아닌 줄은 `recipe-ingredient-non-ingredients.csv`에 이유와 함께 적고, 추천 계산에서 빠지도록 같은 `is_unmatched_seasoning` 칸을 `true`로 넣는다.

SQL은 식재료 이름과 레시피 `(source, source_id)`로 upsert하므로 기존 번호를 유지한다. 레시피 재료 행은 해당 레시피 범위에서 다시 작성해 두 번 적용해도 행 수가 늘지 않는다. 개발용 DB 시험 데이터와 사용자 냉장고 행은 삭제하지 않는다.

식약처 원본의 재료 칸이 빈 691·692·831번과 목록 기호만 있는 799번은 재료 행이 0개인 채 원본 레시피를 보존한다. 상세 화면의 재료 칸은 비어 보인다. 234번은 재료 4개 중 `통마늘`만 별명 사전으로 `마늘`에 연결되고 나머지 3개는 미연결이다. 미연결 필수 재료는 추천에서 항상 부족한 재료로 센다. 사전 번호가 없어 제외 재료 설정에서는 아직 판단할 수 없다.

`aliases.csv`는 `alias,ingredient_name` 두 칸으로 된 별명 샘플이다. `ingredient_name`은 `ingredients.csv`의 `name`과 같은 표준 이름이며 DB 칸이 아니다. DATA-6에서 표준 이름으로 `ingredients.id`를 찾아 `ingredient_aliases.alias`와 `ingredient_aliases.ingredient_id`에 적재한다. `ingredient_aliases.id`는 DB가 만든다. 레시피 데이터에서 합의한 `파` → `대파`, 일반 `홍고추`·`청고추` → `고추`, `크래미` → `게맛살` 기준을 적용했다. 전체 별명 사전은 Layer 2에서 채운다.

식약처 [식품원료 목록의 버섯 검색 결과](https://www.foodsafetykorea.go.kr/portal/safefoodlife/foodMeterial/foodMeterialDB.do?menu_grp=MENUNEW04&menu_no=2968&page=16&query=%EB%B2%84%EC%84%AF&search_type=1)에서 `표고버섯`의 기타명칭 `표고`·`마고`, `팽이버섯`의 기타명칭 `팽나무버섯`을 확인했다. [식품원료 상세 목록](https://www.foodsafetykorea.go.kr/popup/safefoodlife/food/foodRvlv/foodRvlvDetail.do?rvlv_no=814)에서는 `느타리버섯`의 기타명칭 `느타리`를 확인했다. 나머지는 일상 표현과 상품 표기 샘플이며 식약처 이명으로 검증했다고 보지 않는다.

## DATA-9 식재료 별명 확장

DATA-8의 식재료 232개를 기준으로, 로컬에 저장한 식약처 식품원재료 정보 `I1020` 24,899건의 `RPRSNT_RAWMTRL_NM`(대표 원재료명)과 `RAWMTRL_NCKNM`(이명)을 대조했다. 원본은 `scripts/download_food_data.py ingredients`로 받은 `scripts/output/ingredients/`의 JSON이며 API 키와 원본 파일은 Git에 넣지 않는다. I1020 이명 23개와 DATA-8 레시피 연결표에서 표기만 다른 이름 14개를 추가해 총 67개이며, 별명이 연결된 표준 재료는 45개다. 기존 샘플 30개는 유지했다. `python3 scripts/build_seed.py`가 중복 별명, 검색에서 같은 것으로 취급하는 공백·영문 대소문자 중복, 표준 이름과의 충돌, 사전에 없는 연결 대상을 검사한다. DB의 `ingredient_aliases.alias`에도 UNIQUE 제약이 있다.

I1020은 원재료와 가공품을 같은 이름으로 기록한 행이 있다. 예를 들어 `콩나물` 행의 이명 `콩`, `토마토페이스트` 행의 이명 `방울토마토`는 해당 가공품의 별명으로 쓰지 않았다. `대파` 행의 `쪽파`처럼 사전에서 별도 재료인 이름과, `외`·`연`처럼 뜻이 모호한 짧은 이름도 제외했다. 이명이라고 해도 손질·가공 형태가 다른 재료로 이어지는 것은 제외했다. 레시피 연결표의 `다진 마늘` 같은 손질 표기와 `적채`처럼 구별할 수 있는 품종도 별명으로 일괄 등록하지 않았다. 띄어쓰기만 다른 표기는 검색에서 이미 같은 이름으로 처리하므로 추가하지 않았다.

별명이 없는 재료 187개(이름순, DATA-8 기준):

가다랑어포, 가지, 간장, 감자, 감자전분, 강력분, 강황가루, 건대추, 건새우, 건포도, 건표고버섯, 검은콩, 겨자가루, 견과류, 계피가루,
고구마, 고등어, 고사리, 고추기름, 고추냉이, 고추장, 고춧가루, 곤약, 관자, 굴소스, 그린빈스, 김, 김치, 깻잎, 꽃게,
꽈리고추, 꿀, 낙지, 단호박, 달걀노른자, 달걀흰자, 닭가슴살, 닭다리살, 당면, 대구살, 대추, 돼지고기, 된장, 두부, 두유,
들기름, 들깨, 디존 머스타드, 떡볶이떡, 라면, 레드와인, 레몬, 레몬즙, 로즈마리, 마, 마늘가루, 마요네즈, 만가닥버섯, 망고, 매생이,
매실액, 머스터드, 메밀국수, 모시조개, 모짜렐라치즈, 무염버터, 문어, 물, 물엿, 미림, 미역, 민트, 밀가루, 바나나, 바지락,
바질, 바질가루, 박력분, 발사믹식초, 발사믹크림, 밥, 방울토마토, 배, 배추, 백김치, 버터, 베이컨, 베이킹파우더, 부추, 부침가루,
블루베리, 비트, 빵가루, 사과, 사과식초, 삼치, 새우, 생강, 생강가루, 생강즙, 생크림, 설탕, 소금, 소면, 소시지,
순두부, 스테비아, 스파게티면, 시금치, 식빵, 식초, 쌀, 쌀가루, 쌀국수, 쌀뜨물, 쑥갓, 아보카도, 아스파라거스, 아욱, 애플민트,
애호박, 양배추, 연근, 연두부, 연어, 오렌지, 오리고기, 오징어, 올리고당, 완두콩, 요거트, 우엉, 워터크레스, 월계수잎, 유자청,
이스트, 잣, 전복, 조랭이떡, 주꾸미, 중력분, 진미채, 쪽파, 참기름, 참나물, 참치, 찹쌀, 찹쌀가루, 청경채, 청양고추,
체리, 취나물, 치즈, 치커리, 카레가루, 칵테일새우, 캐슈넛, 케일, 콩가루, 콩기름, 콩나물, 크림치즈, 키위, 타임, 토마토,
토마토페이스트, 톳나물, 통후추, 튀김가루, 파마산치즈, 파슬리, 파슬리가루, 파인애플, 파프리카가루, 판젤라틴, 포도, 피망, 피클링스파이스, 함초가루, 햄,
현미, 호두, 호박씨, 홍합, 화이트와인, 후춧가루, 흰후추.

## 레시피 재료 역할 제안

`alternative_group`이 같으면 같은 레시피의 대체 재료다. `alternative_group_minimum`이 비어 있으면 하나, 숫자가 있으면 그 종류 수만큼 필요하다. [직접 읽고 판정한 레시피](recipe-ingredient-reviewed-roles.csv)의 결과가 자동 규칙보다 우선한다. 처음 검토한 10개 레시피의 [별도 검토표](recipe-role-pilot-10-review.csv)도 보존한다.

`recipe-ingredient-role-proposals.csv`는 전체 레시피 재료의 필수(`core`)·보조(`support`) 제안과 근거를 담는다. 빈 `proposed_role`은 원본 누락·불일치나 표현 불가능한 대체 조건 때문에 판정을 보류한 행이다. 행의 `reason`을 확인한다. `python3 scripts/propose_recipe_ingredient_roles.py`로 다시 만든다. 재료 원문이나 순서가 바뀌면 이 파일을 다시 만들고 검토한다. 초기 마이그레이션 SQL은 `python3 scripts/build_recipe_ingredient_roles_migration.py`로 이 파일에서 만든다. 이미 적용한 마이그레이션은 다시 만들지 않는다.

팀 레시피의 역할은 위 CSV가 아니라 `team-recipes.json`의 재료마다 `ingredient_role`로 적는다. 한 레시피에 적기 시작하면 모든 재료에 적고, 필수가 하나 이상 있어야 한다. 아직 검토하지 않은 레시피는 이 칸을 넣지 않는다.

`recipe-ingredient-role-sample-100.csv`는 서로 다른 레시피에서 뽑은 100행의 사람 검토용 표본이다. `ai_role`을 확인하고 `review_role`, `review_note`를 채운다. 이 표본에는 필수 55행, 보조 35행, 보류 10행이 포함된다. 표본에서 수정한 값은 전체 판정 파일에 자동 반영되지 않는다.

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
