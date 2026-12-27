# 초기 데이터 넣기

`seed-data/`의 CSV·JSON이 원본이다. 전체 레시피 메타데이터 `seed-data/all-recipes.json`은 로컬 식약처 원본에서 `python3 scripts/prepare_all_recipe_seed.py`로 만들었다. 원본은 Git에서 제외되므로 시드만 다시 만들 때는 준비 단계를 반복할 필요가 없다. Windows에서는 `python3` 대신 `python` 또는 `py`를 쓴다. 추가 Python 패키지는 필요하지 않다.

```sh
python3 scripts/build_seed.py
```

DATA-10의 `seed-data/recipe-ingredient-embedding-decisions.csv`를 기본 경로에서 읽는다.

스크립트는 표별 생성 행 수와 사전에 연결되지 않은 레시피 재료 이름 종류 수·행 수를 출력한다. 생성된 `seed.sql` 마지막에는 DB의 표별 행 수와 `ingredient_id`가 빈 레시피 재료 행 수·목록을 조회하는 SQL도 있다.

## 개발용 DB

개발용 프로젝트에 연결돼 있는지 확인하고, 저장소 루트에서 다음 명령을 실행한다. Supabase CLI는 `npx`로 실행하며, 비밀번호는 명령이나 저장소 파일에 적지 않는다. `db push --include-seed`는 현재 CLI에서 시드 해시만 갱신하고 실제 행을 넣지 않는 경우가 확인됐다. 따라서 적용 뒤 반드시 행 수를 조회한다. `db query --file supabase/seed.sql`은 파일 크기로 413 오류가 나므로 작은 SQL 파일로 나눈다.

```sh
npx supabase db push --dry-run --remote --include-seed
python3 scripts/apply_seed.py --expected-project fridge-mate-dev
```

적재 스크립트는 연결된 프로젝트가 `fridge-mate-dev`인지 먼저 확인하고, SQL을 CLI 요청 한도에 맞게 나눠 모두 적용한 뒤 다섯 표의 행 수와 냉장고 재료 연결을 검사한다. 레시피와 레시피 재료는 식약처 출처만 센다. 따로 넣은 SNS 레시피는 행 수 검사에 걸리지 않고, 시드를 다시 넣어도 지워지지 않는다. 조각마다 트랜잭션을 사용하며 한 레시피의 재료 행은 같은 조각에 둔다. 두 번 실행해도 각 표의 행 수가 같아야 한다. 다섯 표의 행 수와 미연결 레시피 재료 행 수를 PR 설명에 적는다. `supabase/config.jsonc`의 `db.seed.sql_paths`는 `./seed.sql`을 가리킨다.

`db reset --remote`는 기존 DB를 지우므로 초기 데이터 재적재에 사용하지 않는다.

## 검수한 SNS 레시피 넣기

SNS 레시피는 `seed.sql`에 합치지 않고 따로 넣는다. 파일 양식, 승인·보류·제외 조건, DB 칸 대응표는 [설계 문서](../docs/설계_문서.md) 6-7에 있다. 표 `recipe_social_metadata`가 먼저 올라가 있어야 한다.

1. 검사한다. 파일을 만들지도, DB에 연결하지도 않는다. 레시피마다 판정과 이유가 나오고, 마지막 줄에 승인·보류·제외 건수가 나온다. 폴더 대신 세 파일이 맨 위에 든 ZIP을 줘도 된다.

   ```sh
   python3 scripts/sns_import.py supabase/seed-data/sns/approved
   ```

2. 승인된 레시피의 영상 링크가 지금도 열리는지 확인하고, SQL을 만든다. 승인이 0건이면 파일을 만들지 않고, 이미 있는 파일은 덮어쓰지 않는다. `scripts/output/`은 Git에서 제외된다.

   ```sh
   python3 scripts/sns_import.py supabase/seed-data/sns/approved --sql scripts/output/sns.sql
   ```

3. 시험용 DB에 먼저 넣어 본다. 같은 명령을 두 번 돌려도 행 수가 같아야 한다.

   ```sh
   docker exec -i supabase_db_fridge-mate psql -v ON_ERROR_STOP=1 -U postgres -d postgres < scripts/output/sns.sql
   ```

   PowerShell에서는 `<`를 쓸 수 없고 파이프로 넘기면 한글이 깨질 수 있으니 Git Bash에서 돌린다. `npx supabase db query --file`은 시험용 DB에서 여러 문장을 한 번에 실행하지 못한다.

4. 개발용 DB에 넣는다. 출력의 `Target: project ...`가 개발용인지 확인하고, 확인 질문이 나오면 그때 승인한다.

   ```sh
   npx supabase db query --remote --file scripts/output/sns.sql
   ```

5. 넣은 결과를 조회한다. 레시피마다 한 줄이 나오고 `ingredients`가 검수 파일의 재료 수와 같아야 한다.

   ```sql
   select r.source, r.source_id, r.title, m.is_video_active, m.is_trending, m.is_recommendable,
          (select count(*) from public.recipe_ingredients ri where ri.recipe_id = r.id) as ingredients
   from public.recipes r join public.recipe_social_metadata m on m.recipe_id = r.id order by r.id;
   ```

SQL은 레시피, 재료, 영상 정보를 한 트랜잭션에 넣는다. 재료 이름 하나라도 DB의 사전에 없으면 이번 묶음 전체를 되돌린다. 이때는 사전이 최신인지 확인하고 초기 데이터부터 다시 넣는다.

스크립트를 고치면 `python3 scripts/test_sns_import.py`를 돌린다. 지어낸 데이터만 쓰고 DB는 필요 없다.

## 베타용 DB

관리자만 한다 (BETA-1). 연결은 개발용 프로젝트에 그대로 두고, 명령마다 `--remote=<베타용 ref>`로 베타용 DB를 지정한다. `supabase link`로 연결을 베타용으로 바꾸면, 나중에 개발용에 올릴 마이그레이션이 베타용에 들어갈 수 있다. 베타용 ref는 `npx supabase projects list`의 `fridge-mate-beta` 줄에서 확인한다. 명령마다 출력 첫 줄의 `Target: project ...`가 베타용인지 본다. npx 명령은 `--remote=<ref>`처럼 등호로 붙이고, 파이썬 스크립트는 `--remote <ref>`처럼 띄어 쓴다. 파이썬 스크립트는 `Target confirmed: <ref> (<프로젝트 이름>)`으로 이름도 보여 준다.

```sh
npx supabase db push --dry-run --remote=<베타용 ref>
npx supabase db push --remote=<베타용 ref>
python3 scripts/apply_seed.py --remote <베타용 ref>
python3 scripts/run_db_checks.py --remote <베타용 ref>
```

1. 마이그레이션을 올린다. dry-run 목록이 develop의 `supabase/migrations/`와 같은지 먼저 본다. 늦게 나온 마이그레이션은 같은 명령으로 다시 올린다.
2. 초기 데이터를 넣는다. 개발용과 같은 적재 스크립트이며, 다섯 표의 행 수가 시드 파일과 같은지 검사한다.
3. 점검 SQL을 돌린다. `supabase/tests/`의 점검 파일 5개를 하나씩 트랜잭션 안에서 돌린다. 시험 사용자(`test-a@example.com`, `test-b@example.com`)가 없으면 그 안에서 만들고, 끝나면 모두 되돌린다. 모든 항목이 pass이고 마지막 줄의 시험 사용자 수가 전과 같으면 통과다. 점검하는 동안 사용자 표 일부에 잠깐 쓰기 잠금이 걸리므로, 베타 참가자가 있을 때는 사용자가 적은 시간에 돌린다. 점검 파일 하나가 오류로 멈춰도 나머지를 돌리고 실패로 센 뒤, 마지막에 시험 사용자 수를 다시 확인한다. 점검 파일을 SQL Editor에 직접 붙여 넣으면 시험 사용자를 미리 만들어야 하고 그 데이터가 남으므로 베타용에서는 하지 않는다.

재료에 주인 칸을 더한 마이그레이션(`20261227130000_custom_ingredients.sql`)부터는 마이그레이션을 먼저 올리고 새 `seed.sql`을 넣는다. 예전 `seed.sql`은 이 마이그레이션 뒤에 넣을 수 없다. 사용자가 추가한 재료는 초기 데이터가 건드리지 않고, 적재 스크립트의 행 수에도 세지 않는다.

식재료 사전(`ingredients.csv`)이나 별명(`aliases.csv`)에 이름을 새로 넣었다면, 새 `seed.sql`을 넣은 뒤 바로 아래 SQL을 한 번 돌린다. 사용자가 같은 이름으로 추가한 재료를 공식 재료로 옮긴다. 돌리지 않으면 그 사용자의 냉장고 재료가 레시피와 이어지지 않는다. SQL Editor에서 돌리거나 `npx supabase db query`로 돌린다. 여러 번 돌려도 된다. 도는 동안 냉장고 저장이 잠깐 기다리므로 사용자가 적은 시간에 돌리고, 실패하면 모두 되돌아가니 다시 돌린다.

```sql
select public.merge_custom_ingredients();
```

이 함수는 공식 이름과 별명만 본다. 레시피 연결표(`recipe-ingredient-map.csv`, `recipe-ingredient-embedding-decisions.csv`)에만 넣은 이름은 옮기지 않는다. 그러면 그 이름을 직접 추가했던 사용자는 레시피와 연결이 끊긴다. 같은 재료로 봐도 되는 이름(`다진 생강`과 `생강`)이면 별명에도 넣고, 다른 재료(`실파`와 `대파`)이면 그대로 둔다. `recipe-ingredient-embedding-decisions.csv`에 `unmatched`로 적힌 이름(`해선장`)을 사전에 넣을 때는 그 줄도 같이 고친다. 그대로 두면 사전에 들어와도 레시피와 이어지지 않는다.

DB가 오래 쉬면 명령이 `544 ... connection timeout`으로 실패할 수 있다. 대시보드에서 베타용 프로젝트를 한 번 열어 DB를 깨운 뒤 다시 한다.

알림 예약 작업은 마이그레이션과 함께 올라간다. 발송 주소와 비밀 값(Vault)은 본 주소에 새 버전을 배포한 뒤 넣는다 ([시작 가이드](../docs/시작_가이드.md) 10-4).
