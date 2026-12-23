# DATA-3 식재료 사전 샘플

## DATA-8 전체 레시피 대조 진행 상황

DATA-7 [PR #185](https://github.com/jxxxxnha/fridge-mate/pull/185)의 `all-recipe-ingredients.json`을 기준으로, 기존 128개는 이름과 CSV 행을 그대로 두고 주재료에 나온 명확한 새 재료 104개를 추가했다. 대부분의 새 행은 [USDA FoodKeeper 공개 데이터](https://catalog.data.gov/dataset/fsis-foodkeeper-data)의 품목별 보관기간을 쓰고 ID를 `shelf_life_source`에 적었다. 기간 범위는 기존 DATA-3과 같이 하한을 사용했고, 1개월은 30일로 환산했다. `아몬드`는 껍질을 제거한 품목 #438을 사용했다. 채소·과일에 팀 추정값을 새로 만들지 않았다. 자주 사는 재료는 목록이 정해지지 않아 추가하지 않았다.

`대추`는 [농촌진흥청 농사로에 실린 생대추 보관 안내](https://www.nongsaro.go.kr/portal/ps/psx/psxs/newsMainView.ps?menuId=PS65437&newsSeqNo=128278)의 냉장 1~2주 중 7일을, `연근`은 [농촌진흥청 농사로 영상](https://www.nongsaro.go.kr/portal/ps/psb/psby/vodPlay.ps?cntntsNo=252482&menuId=PS00069&mvpNo=2803)의 냉장 10일을 사용했다. 두 품목은 건조 대추·손질한 연근의 기간으로 일반화하지 않는다.

`미나리`는 [aT의 냉장 1~5℃ 보관 안내](https://www.at.or.kr/article/apko362000/view.action?articleId=28689&at.condition.currentPage=296&at.condition.currentPage=356)를 따르되, 일수는 FoodKeeper #288의 신선 허브 7~10일 중 7일을 **유사품목 보수값**으로 적용했다. `참나물`도 #288의 유사품목 보수값이다. 이는 품목별 직접 시험값이 아니므로 팀 검토가 필요하다. `실파`는 [농촌진흥청 농사로의 대파·실파 설명](https://www.nongsaro.go.kr/mfood/kfi/foodMonth/view?cntntsNo=208287&code=&dtlCode=2&menuId=PS03924&month=03&tabCode=1)에 따라 `대파`로 연결했다.

분리한 `달걀흰자`·`달걀노른자`는 [FoodSafety.gov 냉장 보관표](https://www.foodsafety.gov/print/pdf/node/15?id=cold-storage-table)의 2~4일 중 2일을 적용했다. 껍데기가 있는 달걀의 기존 7일과는 별도다. `찹쌀`은 [식약처 어린이 급식관리지침서 표 2-14](https://www.foodsafetykorea.go.kr/upload/20150804/20150804111802_1438654682476.pdf)의 쌀 3개월을 같은 건조 곡류 기준으로 적용했다.

현재 주재료 13,002건 중 10,404건(80.0%)이 연결된다. 이 중 9,308건은 사전 이름과 정확히 일치하고, 1,096건은 `recipe-ingredient-map.csv`의 명시적 표기 연결을 따른다. 이 파일은 **레시피 원문을 표준 이름에 연결하기 위한 파일**이며 DATA-9의 사용자 검색용 별명 사전과 다르다. 원문 `raw_text`는 바꾸지 않는다. 전체 레시피 적재 작업(DATA-12)은 이 연결표를 사용해야 한다. 현재 샘플 시드 생성기는 이 파일을 읽지 않는다. 서로 다른 미연결 이름은 1,375개다. `•`처럼 뜻을 알 수 없는 항목은 번호를 지어내지 않고 검토 대상으로 남겼다. DATA-7 결과에 표준화되지 않은 이름이 많으므로 이 숫자를 최종 연결률로 쓰지 않는다. 전체 파일이 들어온 뒤 `python3 scripts/validate_ingredient_seed.py`로 같은 계산을 다시 할 수 있다. 머지 전에는 `--all-recipes 경로`로 PR 결과 파일을 지정한다.

연결표는 `다진 마늘`처럼 손질 표현을 뗀 이름, `브로컬리`처럼 표기만 다른 이름, 설계 문서 6-1의 대체 가능한 재료 규칙, DATA-2에서 확인한 `파`→`대파`·`홍고추`→`고추` 기준만 적용한다. 제품 종류나 형태가 달라 보관기간과 쓰임이 달라질 수 있는 항목은 자동으로 합치지 않는다.

남은 이름은 `--missing-report 파일.csv`로 빈도, 레시피 번호, 원문 예시를 담은 검토표를 만든다. 현재 결과는 `recipe-ingredient-unmatched-review.csv`에 저장했다. 1,375개 이름 중 931개는 한 번씩만 등장한다. 예를 들어 `무순`·`밤`은 품목별 보관기간을 확인한 뒤 새 행을 추가하고, `맛간장`·`육수`처럼 제품이나 제조 방식에 따라 기간이 달라지는 이름은 원문을 검토한다. `•`와 문장 조각은 재료로 등록하지 않는다. `흰후추`·`통후추`처럼 형태에 따라 쓰임이 달라질 수 있는 이름은 자동으로 `후춧가루`에 합치지 않는다. 출처를 찾지 못한 보관기간은 임의의 숫자로 채우지 않는다.

`ingredients.csv`는 `ingredients` 표의 `id`를 제외한 칸을 표 이름 그대로 사용한다. `id`는 DB가 만든다. 보관하지 않는 위치의 소비기한은 빈 칸이며, DATA-6 적재 시 SQL `NULL`로 넣는다. `is_basic_seasoning`과 `is_always_available`은 소문자 `true`/`false`다. `is_always_available`은 물만 `true`다. DATA-2의 `recipe-ingredient-names.json` 126개와 기존에 추가한 라면·햄을 포함한다. DATA-8에서 104개를 더해 현재 총 232개다. 이 파일을 고치면 `ai-server/app/ingredients.csv`로도 똑같이 복사한다. AI 서버가 이름 목록과 기본 단위를 거기서 읽고, 둘이 다르면 ai-server 시험이 실패한다 (#128).

소비기한 숫자는 등록 시점부터의 기본 일수다. 공공기관이 공개한 **보관 권장기간**은 제품에 표시된 소비기한과 다르다. 주요 근거는 [식약처 어린이 급식관리지침서](https://www.foodsafetykorea.go.kr/upload/20150804/20150804111802_1438654682476.pdf), [식품안전나라 냉장보관 기간](https://www.foodsafetykorea.go.kr/portal/board/boardDetail.do?bbs_no=bbs001&menu_no=3120&ntctxt_no=21793), [미국 농무부 USDA FoodKeeper 데이터](https://catalog.data.gov/dataset/fsis-foodkeeper-data), [유타주립대 식품보관표](https://extension.usu.edu/preparedness/files/food-storage/food-storage-in-the-home.pdf), [캔자스주립대 상온 보관표](https://extension.usu.edu/tooele/files/Cupboard_Storage-KSU_Ext.pdf)다. `김`은 [일본 농림수산성의 밀봉 실온 보관 안내](https://www.maff.go.jp/j/heya/annai/tusin/attach/pdf/index-27.pdf), `톳나물`은 [샘표 식재료 연구](https://www.sempio.com/research/result/37), `고추냉이`는 [일본 농림수산성의 생뿌리 보관 안내](https://www.maff.go.jp/j/pr/aff/2012/producer01.html)를 적용했다. 건조 가다랑어포·다시마·미역·메밀국수·쌀국수의 90일은 [일본 농림수산성의 건조식품 수개월 이상 보관 안내](https://www.maff.go.jp/j/pr/aff/1909/spe2_01.html)를 **3개월로 보수적으로 수치화한 값**이다. 품목별 직접 시험값은 아니다. `전분`은 FoodKeeper의 옥수수전분 값이므로 전분 종류가 다르면 재검토해야 한다. USDA 공식 다운로드 서버가 자동 요청을 거부해, [공개된 원본 데이터 사본](https://raw.githubusercontent.com/haggman/A4I2026-challenge-2-food-equity/main/data/foodkeeper.json)을 사용했다(SHA-256 `e84caab9d4b603209e31d21d5027c41d29adfecbca7051ff7322e9fb0226c01d`). 사본을 공식 서버 파일과 바이트 단위로 비교하지는 못했다.

CSV의 `shelf_life_source`에는 식약처 표 번호 또는 FoodKeeper 품목 ID를 적었다. 기간이 범위로 제시되면 하한을 일수로 바꿨고, 1주=7일·1개월=30일·1년=365일로 계산했다. `깨`는 FoodKeeper의 참깨 5년을 그대로 쓰지 않고 365일로 낮춰 `기반 보수값`이라고 표시했다. `마요네즈`와 `디존 머스타드`의 값은 **개봉 후 냉장** 기준이다. `레몬즙`은 시판 병 제품(FoodKeeper #448)의 **개봉 후 냉장** 값이다. 레시피에 나오는 레몬즙을 시판 제품으로 보고, 직접 짠 즙(#536, 6일) 대신 이 값을 썼다. `토마토`는 익은 뒤 실온 7일(FoodKeeper #306 보관 팁), `아보카도`·`배`·`파인애플`은 익은 뒤 냉장 기준이다.

## 권장 위치 밖의 소비기한

설계 문서 6-3에 따라 사용자가 보관 위치를 바꾸면 소비기한 출처가 "추정"일 때 그 위치의 기본 소비기한으로 다시 계산한다. 그래서 권장 위치가 아니어도 실제로 둘 수 있는 위치의 값을 채웠다.

- 출처가 FoodKeeper 항목인 재료는 같은 항목에 있는 다른 위치 값을 함께 넣었다. 구매일 기준 값을 먼저 쓰고, 개봉 후 값은 쓰지 않았다. 개봉 후 냉장 기준인 `마요네즈`·`디존 머스타드`·`유자청`·`레몬즙`은 기준이 섞이지 않게 다른 위치를 채우지 않았다. FoodKeeper 보관 팁상 조건이 다른 값도 넣지 않았다: `마늘` 냉장(쪼갠 알 기준, 통마늘은 실온), `감자` 냉동(익혀서 으깬 감자 기준).
- 범위 하한을 일수로 바꿀 때 "12 Months"는 360일, "1 Year"는 365일이 된다. 같은 기간이지만 원문 단위를 그대로 바꾼 결과다 (예: `건대추` 냉장 360, 냉동 365).
- 식약처·식품안전나라 값을 쓴 육류·해산물·가공식품 등은 비슷한 FoodKeeper 항목의 냉동 값을 넣고, 출처 칸에 `; 냉동: USDA FoodKeeper #번호 품목`으로 적었다. 돼지고기·소고기는 가장 짧은 다진 고기 값(90일), 낙지는 오징어 값을 썼다.
- FoodKeeper의 채소·과일 냉동 값은 손질하거나 데쳐서 얼린 경우 기준이다.
- FoodKeeper가 냉동을 권하지 않는 재료(달걀, 오이, 아보카도 등)와 근거가 없는 재료(조랭이떡, 매생이 등)는 비워 두었다. 빈 위치로 옮기면 기본값으로 다시 계산할 수 없으니, 그때 어떻게 할지는 소비기한 계산을 만드는 쪽에서 정해야 한다.

128개 중 62개가 두 곳 이상의 값을 가진다. 식품유형별 [식약처 소비기한 참고값](https://www.foodsafetykorea.go.kr/portal/board/boardDetail.do?bbs_no=bbs091601&menu_no=3862&ntctxt_no=1093859)은 제조일·제품별 조건이 달라 구매 후 기본 일수로 그대로 옮기지 않았다.

**남은 13개는 아직 근거가 확인되지 않은 `팀 추정`이다.** CSV의 출처 칸은 이 사실을 드러내기 위한 표시이며, 해당 숫자가 검증됐다는 뜻이 아니다. `두유`·`게맛살`은 FoodKeeper에서도 포장지 날짜를 따르라고 한다. 재료 상태와 포장에 따라 기간이 크게 다른 항목도 있다. 품목별 근거를 찾거나 팀이 추정값을 검토하기 전에는 시드 데이터가 완료됐다고 볼 수 없다. 포장지 날짜나 직접 입력한 날짜는 설계 문서 6-3에 따라 기본값보다 우선한다.

근거 미확인 13개: 게맛살(냉장, 냉동은 FoodKeeper #149), 고사리, 곤약, 두유, 들깨, 들깨가루, 매생이, 미림, 발사믹크림, 생강즙, 쌀뜨물, 조랭이떡, 진미채.

`물`과 `소금`의 권장 보관 위치 소비기한은 빈 칸(`NULL`)이다. [FoodKeeper #413](https://catalog.data.gov/dataset/fsis-foodkeeper-data)와 [식약처 표 2-16](https://www.foodsafetykorea.go.kr/upload/20150804/20150804111802_1438654682476.pdf)이 각각 보관 기간을 **무기한**으로 안내한다. PR #70 리뷰에서 이 두 품목은 `NULL`을 **"기한 없음"**으로 쓰기로 했다. DATA-6 적재와 소비기한·"곧 상함" 계산은 기본 소비기한이 `NULL`이면 소비기한도 비워 두고 알림 대상에서 뺀다. 검증 스크립트는 출처에 "무기한"이 적힌 행만 이 예외로 본다.

기본 소비기한은 앱에 등록한 날부터 계산하므로, 토마토페이스트·굴소스·머스터드·디존 머스타드·레드와인·화이트와인은 **개봉 후 냉장** 기간을 쓴다. FoodKeeper에 범위가 있으면 하한을 쓴다(토마토페이스트 5일, 굴소스 90일, 두 와인 1일). 미개봉 실온 기간은 이 여섯 품목의 기본값에 넣지 않는다. 포장지 날짜나 사용자가 직접 입력한 날짜가 있으면 설계 문서 6-3에 따라 그 날짜가 우선한다. [USDA FoodKeeper 원본 데이터](https://catalog.data.gov/dataset/fsis-foodkeeper-data)를 기준으로 했다.

그 밖의 값은 신선한 재료와 미개봉 제품을 기준으로 한다. 손질·개봉한 재료, 직접 만든 밥·쌀뜨물은 상태에 따라 더 빨리 소비해야 한다. 이름만으로 제품 종류가 모호한 `참치`는 생선으로 보고 냉장 1일을 두었다. 참치 통조림은 별도 제품으로 다룰지 AI팀과 정해야 한다. `두유`는 멸균 제품의 미개봉 실온 보관을 가정했다. 제품에 적힌 보관 방법이 다르면 제품 표시를 따른다.

기본 양념 10개: 간장, 고춧가루, 고추장, 된장, 물, 설탕, 소금, 식용유, 참기름, 후춧가루. 사용자가 검토 후 확정한 목록이다. `물`은 DATA-2에서도 기본 양념으로 합의했다. Issue 메모의 10~15개는 제안이며 필수 개수 조건은 아니다. 온보딩 화면에는 `물`을 뺀 9개를 보여 준다 (설계 문서 4장: 물은 부족한 재료 목록과 온보딩 체크 목록에 넣지 않는다). FE 담당자의 길이 확인이 필요하다. 전체 표준 이름은 영수증 인식 사전으로도 쓰이므로 AI팀의 최종 확인이 필요하다.

저장소 루트에서 검증한다. Windows에서는 `python3` 대신 `py`(또는 `python`)를 쓴다. 외부 패키지는 필요하지 않다.

```sh
python3 scripts/validate_ingredient_seed.py
```
