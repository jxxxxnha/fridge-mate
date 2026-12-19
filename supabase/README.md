# 초기 데이터 넣기

`seed-data/`의 CSV·JSON이 원본이다. 전체 레시피 메타데이터 `seed-data/all-recipes.json`은 로컬 식약처 원본에서 `python3 scripts/prepare_all_recipe_seed.py`로 만들었다. 원본은 Git에서 제외되므로 시드만 다시 만들 때는 준비 단계를 반복할 필요가 없다. 추가 Python 패키지는 필요하지 않다.

```sh
python3 scripts/build_seed.py
```

DATA-10 PR이 머지되기 전에는 `python3 scripts/build_seed.py --decisions /경로/recipe-ingredient-embedding-decisions.csv`로 PR의 결정 파일을 지정한다. 머지 후에는 기본 경로를 읽는다.

스크립트는 표별 생성 행 수와 사전에 연결되지 않은 레시피 재료 이름 종류 수·행 수를 출력한다. 생성된 `seed.sql` 마지막에는 DB의 표별 행 수와 `ingredient_id`가 빈 레시피 재료 행 수·목록을 조회하는 SQL도 있다.

## 개발용 DB

개발용 프로젝트에 연결돼 있는지 확인하고, 저장소 루트에서 다음 명령을 실행한다. Supabase CLI는 `npx`로 실행하며, 비밀번호는 명령이나 저장소 파일에 적지 않는다. `db push --include-seed`는 현재 CLI에서 시드 해시만 갱신하고 실제 행을 넣지 않는 경우가 확인됐다. 따라서 적용 뒤 반드시 행 수를 조회한다. `db query --file supabase/seed.sql`은 파일 크기로 413 오류가 나므로 작은 SQL 파일로 나눈다.

```sh
npx supabase db push --dry-run --remote --include-seed
python3 scripts/split_seed_sql.py /private/tmp/fridge-mate-seed-chunks
failed=0; for file in /private/tmp/fridge-mate-seed-chunks/*.sql; do npx supabase db query --remote --file "$file" --yes || { failed=1; break; }; done; test "$failed" -eq 0
```

`db query` 대상이 `fridge-mate-dev`인지 확인한다. 조각을 만드는 폴더는 비어 있어야 한다. 각 조각은 트랜잭션으로 적용하며 한 레시피의 재료 행은 같은 조각에 둔다. 두 번 적용해도 각 표의 행 수가 같아야 한다. 실제 행 수는 `npx supabase db query --remote --read-only "select count(*) from public.recipes"`처럼 조회한다. 다섯 표의 행 수와 미연결 레시피 재료 행 수를 PR 설명에 적는다. `supabase/config.jsonc`의 `db.seed.sql_paths`는 `./seed.sql`을 가리킨다.

`db reset --remote`는 기존 DB를 지우므로 초기 데이터 재적재에 사용하지 않는다. 베타용 DB 적재는 이 작업 범위 밖이다.
