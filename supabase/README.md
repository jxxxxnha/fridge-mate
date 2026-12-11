# 초기 데이터 넣기

`seed-data/`의 CSV·JSON이 원본이다. 원본을 고친 뒤 저장소 루트에서 아래 명령으로 `seed.sql`을 다시 만든다. 추가 Python 패키지는 필요하지 않다.

```sh
python3 scripts/build_seed.py
```

스크립트는 표별 생성 행 수와 사전에 연결되지 않은 레시피 재료 이름·행 수를 출력한다. 생성된 `seed.sql` 마지막에는 DB의 표별 행 수와 `ingredient_id`가 빈 레시피 재료 행 수·목록을 조회하는 SQL도 있다.

## 개발용 DB

개발용 프로젝트에 연결돼 있는지 확인하고, 저장소 루트에서 다음 명령을 실행한다. Supabase CLI는 `npx`로 실행하며, 비밀번호는 명령이나 저장소 파일에 적지 않는다.

```sh
npx supabase db push --dry-run --remote --include-seed
npx supabase db push --remote --include-seed
```

두 번째 명령을 다시 실행해도 각 표의 행 수가 같아야 한다. 출력된 표별 행 수와 미연결 레시피 재료가 있으면 그 목록을 PR 설명에 적는다. `supabase/config.jsonc`의 `db.seed.sql_paths`가 `./seed.sql`을 가리킨다.

`db reset --remote`는 기존 DB를 지우므로 초기 데이터 재적재에 사용하지 않는다. 베타용 DB 적재는 이 작업 범위 밖이다.
