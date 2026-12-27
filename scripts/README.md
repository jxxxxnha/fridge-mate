# 일회성 데이터 스크립트

## 장보기 추천 학습과 비교 (#335)

저장소 루트에서 Python 3.12로 실행한다. 학습과 평가에만 NumPy와 PyTorch가 필요하다. 이 결과는 NumPy 2.4.6, PyTorch 2.14.1 CPU로 만들었다. 웹과 AI 서버에는 설치하지 않는다.

```sh
python -m venv scripts/.venv
scripts/.venv/bin/python -m pip install numpy==2.4.6 torch==2.14.1
scripts/.venv/bin/python scripts/shopping_model.py
scripts/.venv/bin/python scripts/test_shopping_model.py
scripts/.venv/bin/python scripts/evaluate_shopping.py
scripts/.venv/bin/python scripts/evaluate_shopping.py --seed 17
cd web
node --test tests/shopping-recommendation.test.mjs
```

Windows에서는 `scripts/.venv/bin/python`을 `scripts/.venv/Scripts/python.exe`로 바꾼다. 레시피나 사전이 바뀌면 시드 검토 후 `shopping_model.py`를 다시 실행한다. `web/src/lib/shopping-model.json`(재료 이름, 빈도 보정값, 행 우선 float32 가중치의 Base64)과 `web/tests/shopping-cases.json`(Python 추천 순서)을 함께 검토하고 커밋한다. 사전 번호는 저장하지 않는다.

### 선택 근거

서비스용 모델은 식약처 레시피 1,126개, 재료 207종, 연결 7,534개로 학습했다. 사용자 데이터는 쓰지 않는다. 가중치는 float32로 저장하고, Python과 웹에서 추론할 때는 64비트로 계산한다. 동점이면 모델의 재료 순서를 따른다.

교차검증은 드문 재료를 빼기 전에 재료 구성이 같은 레시피끼리 묶어 5개로 나눈다. **각 학습 묶음에서만** 3회 이상 나온 재료, 흔한 10종과 무관한 재료를 뽑을 빈도를 정한다. 이 재료 목록으로 바꿨을 때 재료가 셋 미만이거나 학습 레시피와 같아지는 시험 레시피는 제외한다. 따라서 모델에 포함된 재료를 맞히는 성능을 잰다. 처음 보는 재료까지 맞히는 비율은 알 수 없다.

기본 분할은 1,050개 레시피에서 재료를 하나씩 가린 7,323문제다. 레시피별로 정답이 5개 안에 든 비율을 구한 뒤 레시피마다 똑같이 가중했다. 아래 각 칸은 **원래 재료만 / 무관한 재료 5개 추가** 순이다.

| 방법 | 적중률 | 흔한 10종 외의 정답 적중률 | 추천 중 흔한 10종 비중 |
|---|---|---|---|
| 인기순 | 25.71 / 27.91% | 0.09 / 0.50% | 99.54 / 97.58% |
| EASE (λ=25) | 36.94 / 33.96% | 18.80 / 13.53% | 51.74 / 54.98% |
| 기존 Mult-VAE 고정 설정 | 34.71 / 33.12% | 17.82 / 13.97% | 46.10 / 47.48% |
| 변경한 Mult-VAE 단독 | 35.08 / 33.06% | 16.69 / 12.76% | 51.62 / 52.26% |
| **Mult-VAE + EASE 결합** | **36.27 / 34.21%** | **20.98 / 17.21%** | **38.79 / 38.93%** |

이슈의 34.2%는 묶음마다 설정을 고른 값이다. 여기서는 기존 최종 학습 설정(dropout 0.3, 추가 재료 최대 5개, 80회)을 고정해서 대조했다. `--sweep`으로 크기, dropout, KL 가중치, 추가 재료 수, 학습 횟수가 다른 8가지 설정을 비교할 수 있다. 빈도 보정과 EASE 결합 비중도 바꿔 보았다. EASE 단독의 일반 적중률이 가장 높지만 흔한 재료 비중도 높다. 두 조건에서 흔한 10종 비중이 약 40%이고 나머지 재료의 적중률도 높은 결합 방식을 골랐다.

선택한 모델은 은닉 128, 잠재 32, dropout 0.5, KL 가중치 0.5, 추가 재료 최대 3개, 120회다. 시드 0·1·2의 평균 확률에 이슈의 빈도 보정 0.6을 적용하고, 별도로 학습한 EASE 점수를 더한다. 식은 설계 문서 4장에 있다.

`--seed 17`로 다시 나눈 1,052개 레시피의 7,332문제에서는 기존 고정 설정 **34.60 / 32.58%**에서 결합 **36.36 / 33.95%**로 올랐다. 차이의 레시피 단위 부트스트랩 95% 구간은 각각 +0.98~2.55%p, +0.62~2.12%p다. 기존에 보고한 36.16 / 33.98%는 전체 데이터로 재료 207종을 먼저 정한 7,413문제의 결과다. 평가 문제가 바뀌어 새 수치와 직접 비교할 수 없다. 같은 원본에서 설정을 탐색했으므로 새 데이터에서의 성능이나 실제 구매 의향을 보장하지 않는다.

## DATA-10 레시피 재료명 임베딩 후보

무료 로컬 모델 [`dragonkue/multilingual-e5-small-ko`](https://huggingface.co/dragonkue/multilingual-e5-small-ko)를 사용한다. 한국어 검색용 모델이며 API 키와 유료 호출이 없다. 재실행 결과를 고정하려고 모델 리비전 `bba4cb8e3299d445c04f62bf62e2b26461d03715`를 사용한다. 모델 파일은 처음 실행할 때 내려받아 로컬 캐시에 둔다. 새 라이브러리 `sentence-transformers`는 이름 임베딩과 유사도 계산에 필요하며 이 일회성 스크립트에만 설치한다.

```sh
python3 -m venv scripts/.venv
scripts/.venv/bin/python -m pip install -r scripts/requirements-embedding.txt
scripts/.venv/bin/python scripts/match_recipe_ingredients.py
python3 scripts/match_recipe_ingredients.py --check
```

`all-recipe-ingredients.json`의 필수 재료만 센다. `ingredients.csv`의 표준 이름, `recipe-ingredient-map.csv`의 명시적 연결, `aliases.csv`의 별명과 일치하지 않는 이름마다 사전 후보 5개를 `recipe-ingredient-embedding-candidates.csv`에 적는다. 많이 나오는 이름부터 보여 준다. 점수는 후보 순서를 위한 값이며 자동 확정 기준이 아니다. 후보 파일은 다시 실행하면 재생성된다.

`recipe-ingredient-embedding-decisions.csv`에는 안전한 자동 연결 후보를 먼저 적는다. 공백·따옴표·구두점만 제거했을 때 후보 이름과 정확히 같으면 `connect`(`auto_exact_name`), 그 밖은 `pending`으로 둔다. 유사도 점수만으로는 자동 연결하거나 미연결을 확정하지 않는다. 사람은 필요한 행을 검토해 `decision`을 `connect`, `new`, `unmatched` 중 하나로 고치고 `decision_source`를 `human`으로 바꾼다. `connect`는 사전에 있는 표준 이름을 `ingredient_name`에 적는다. `new`는 새로 만들 표준 이름을 적고 사전 행을 검토·추가한다. 사전에 추가한 뒤에는 `new` 행을 지우지 않는다. 레시피 이름이 새 표준 이름과 같으면 미연결 목록에서 빠져도 결정을 보존하고, 다르면 미연결 목록에 남아도 이미 추가된 표준 이름을 유효한 `new` 대상으로 본다. 연결표를 따로 추가했다면 새 표준 이름을 가리켜야 한다. `unmatched`는 대상을 비워 둔다. 스크립트는 기존 사람 결정을 보존하며 잘못된 대상이나 중복을 거절한다. PR에는 확정된 연결 기준 필수 재료 행의 연결률 전후를 적는다. DATA-12는 사람 확정 결과와 미검토 항목을 구분해 초기 데이터에 반영한다.

DATA-9 별명 PR이 머지되면 스크립트를 다시 실행한다. 이미 결정한 이름이 새 별명으로 연결되어 더 이상 미연결이 아니면 충돌을 알리며 멈춘다. 해당 행을 검토하고 결정 파일에서 제거한 뒤 재실행한다.

## 식약처 원본 데이터 받기

Python 3.10 이상과 식품안전나라 Open API 인증키가 필요하다. 추가 패키지는 설치하지 않는다.

1. `scripts/.env.example`을 `scripts/.env`로 복사하고 UTF-8로 저장한다. `FOOD_SAFETY_API_KEY`에 키를 넣는다. 식품원재료 서비스에 다른 키를 받았다면 `FOOD_INGREDIENT_API_KEY`에도 넣는다. 실제 키는 채팅이나 Git에 올리지 않는다.
2. 저장소 루트에서 `python3 scripts/download_food_data.py recipes`를 실행한다. 식품원재료 정보는 `python3 scripts/download_food_data.py ingredients`, 둘 다 받으려면 `python3 scripts/download_food_data.py all`을 실행한다. Windows에서는 `python3` 대신 `py` 또는 `python`을 쓴다.
3. 중간에 멈추면 같은 명령을 다시 실행한다. 시작할 때마다 API에 현재 전체 건수를 한 번 요청해 저장본과 비교하고, 같으면 정상 저장된 페이지를 건너뛴다. 마지막에 `Complete ...: 저장 건수/API 전체 건수`가 같으면 완료다.

응답 JSON은 수정 없이 `scripts/output/recipes/`와 `scripts/output/ingredients/`에 페이지별로 저장한다. 이 폴더와 `scripts/.env`는 Git에서 제외된다. 파일을 임의로 수정하거나 삭제하면 건수 검증이 실패할 수 있다. 데이터가 수집 중 바뀌어 전체 건수가 달라졌다면 출력 폴더의 해당 서비스 페이지만 지우고 다시 받는다.

레시피 서비스 `COOKRCP01`에는 메뉴명, 재료정보, 만드는 법, 이미지 경로, 요리 종류와 방법이 있다. 원재료 서비스 `I1020`에는 원재료명과 이명(`RAWMTRL_NCKNM`)이 있다. 이 스크립트는 영양성분 DB를 받지 않는다.

식품안전나라 API 문서에는 한 요청 최대 1,000건, 증분 조건 없이 시간당 100회, 06~19시 인증키·서비스별 최대 300회, 파일 다운로드 일 10회 제한이 나온다. 일일 총 API 호출 한도는 별도로 명시되지 않았다. 오류가 나면 멈추며 자동 재시도하지 않아 호출 수를 더 쓰지 않는다. 서비스 메타정보의 `API호출제한`은 레시피 1,000, 원재료 500으로 표시되지만 기간과 의미가 명시되지 않아 일일 한도로 가정하지 않는다.

- [레시피 API 문서](https://www.foodsafetykorea.go.kr/api/newDatasetDetail.do?svc_no=COOKRCP01)
- [식품원재료 API 문서](https://www.foodsafetykorea.go.kr/api/openApiInfo.do?menu_grp=MENU_GRP31&menu_no=661&show_cnt=10&start_idx=1&svc_no=I1020)

## 전체 레시피 재료 나누기

`python3 scripts/parse_all_recipe_ingredients.py prepare`는 저장된 원본 전체를 확인하고 아직 결과가 없는 레시피만 `scripts/output/recipe-ingredients/pending.json`에 적는다. 다시 실행하면 완료된 번호를 제외한다. 입력에는 식약처 번호, 이름, 재료 원문이 들어간다.

이 결과는 로컬 원본을 규칙 기반으로 분리하고, 모호한 항목은 별도 검토하여 만든다. 외부 LLM API와 키는 사용하지 않는다. 모르는 수량과 단위는 지어내지 않고 `null`로 둔다.

각 분리 결과는 다음 양식의 JSON 파일로 만들어 `python3 scripts/parse_all_recipe_ingredients.py import-result 경로.json`으로 검증·저장한다. `source_text`는 `pending.json`의 원문을 그대로 사용한다. 이름은 원문 표기로 두고 사전 연결·표준화는 연결표에서 한다. `raw_text`는 원본에 실제로 나온 부분이어야 한다. 재료가 붙어 있으면 각각의 `raw_text`로 나누고, 선택 표시가 붙은 재료부터 `is_optional`을 `true`로 둔다. 원문을 보존하고 수량은 숫자 또는 `null`, 모르는 단위는 `null`로 둔다. g·ml와 개·장 같은 수량이 함께 있으면 g·ml를 우선한다. kg과 L는 각각 g과 ml로 바꾸고, 큰술·작은술·컵은 그대로 둔다. “약간”, “적당량”만 있는 재료는 수량과 단위를 `null`로 둔다. `마늘 15(3개)`처럼 단위 없는 숫자와 단위 있는 수량이 함께 있으면 단위 있는 수량을 쓴다. 범위와 g이 함께 적힌 `6~7개=50g`은 50g을 쓴다.

```json
{
  "source_id": "원본의 RCP_SEQ",
  "source_text": "양파 1개, 소금 약간",
  "ingredients": [
    {"raw_text": "양파 1개", "ingredient_name": "양파", "quantity": 1, "unit": "개", "is_optional": false},
    {"raw_text": "소금 약간", "ingredient_name": "소금", "quantity": null, "unit": null, "is_optional": false}
  ]
}
```

개별 결과는 Git에서 제외된 `scripts/output/recipe-ingredients/results/`에 저장된다. 전체가 완료되면 `python3 scripts/parse_all_recipe_ingredients.py export`로 `supabase/seed-data/all-recipe-ingredients.json`을 만든다. 다른 컴퓨터에서는 이 전체 결과 파일을 완료 기록으로 읽어 다시 처리하지 않는다. 개별 결과를 고쳤다면 `export --refresh`로 전체 파일을 갱신한다. 기존 50개 `recipes.json`은 그대로 둔다. `python3 scripts/parse_all_recipe_ingredients.py review --seed 2026`으로 무작위 20개 원문 대조표를 만든다. 검토표는 기존 파일을 덮어쓰지 않는다. 검토표에 실제 확인 결과를 표시하고 PR에 요약한다. 자동 검증은 사람의 검토를 대신하지 않는다.

현재 결과는 원본 1,156건과 재료 13,143줄이다. 원본 재료 칸이 빈 691·692·831번과 목록 기호만 있는 799번은 빈 배열로 두었다. 3069번의 단독 `10g`은 재료 이름을 알 수 없어 `확인 필요`로 표시했다. 원문에 수량만 있고 단위가 없는 항목은 수량과 단위를 `null`로 남겼다. 기존 무작위 20건 검토 기록은 `supabase/seed-data/recipe-ingredient-review-20-seed-2026.md`에 있다. 이후 리뷰에서 발견된 붙은 재료, 선택 표시, 이름, 단위 오류를 수정했으며 전체 결과의 자동 검증을 다시 실행했다. 수정된 레시피 543건은 사용자가 원문과 최종 결과를 모두 대조해 543건 모두 맞다고 확인했다. 기록은 `supabase/seed-data/recipe-ingredient-data-7-final-review.md`에 있다.

## SNS 인기 메뉴 집계

`python scripts/aggregate_sns_trend.py 수집표.xlsx --base-date 2026-12-26 --compare`는 수집표를 메뉴별로 집계하고 후보의 인기 표시를 판정해 화면에 출력한다. 표준 라이브러리만 쓰며 파일이나 DB에 쓰지 않는다. 기준과 판정 결과, 다시 계산하는 순서는 [SNS 인기 메뉴 선정 기준](../docs/SNS_인기_메뉴_기준.md)에 있다.

메뉴를 묶는 규칙은 `scripts/sns_trend_menus.json`에 둔다. `label`은 수집표의 분류 이름, `include`와 `exclude`는 사람이 확인한 영상 ID, `search`는 아직 나누지 않은 영상을 찾는 정규식이다(제목의 공백을 지우고 비교한다). `candidates`의 `video_checked`는 대표 영상을 확인했고 AI 제작 표시가 없을 때만 `true`로 둔다. `true`가 아니면 채널 수와 상관없이 보류하고 `note`를 이유로 보여 준다. 수집표 원본은 커밋하지 않는다.

시험은 `python scripts/test_aggregate_sns_trend.py`로 돌린다. 지어낸 데이터만 쓴다.

## SNS 후보 수집과 영상 점검

- `python scripts/collect_sns_candidates.py --base-date 2027-01-03`: 기준일까지 7일 동안 올라온 유튜브 영상을 모아 검수할 후보 표를 만든다. 검색어와 정렬 조건은 `scripts/sns_collect_config.json`에 있다.
- `python scripts/check_sns_videos.py check 원본목록.csv --date 2027-01-25`: 이미 넣은 영상이 아직 열리는지 점검한다. `sql` 명령은 담당자가 확인한 링크만 끄는 SQL 파일을 만든다.

둘 다 표준 라이브러리만 쓰고 DB에 연결하지 않는다. `YOUTUBE_API_KEY`가 필요하고 결과는 `scripts/output/`에 둔다. 실행법, 키 관리, 다시 돌리는 방법은 [SNS 후보 수집과 영상 점검 가이드](../docs/SNS_수집_점검_가이드.md)에 있다. 시험은 `python scripts/test_sns_collect.py`로 돌리며 지어낸 응답만 쓴다.
