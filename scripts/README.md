# 식약처 원본 데이터 받기

Python 3.10 이상과 식품안전나라 Open API 인증키가 필요하다. 추가 패키지는 설치하지 않는다.

1. `scripts/.env.example`을 `scripts/.env`로 복사하고 UTF-8로 저장한다. `FOOD_SAFETY_API_KEY`에 키를 넣는다. 식품원재료 서비스에 다른 키를 받았다면 `FOOD_INGREDIENT_API_KEY`에도 넣는다. 실제 키는 채팅이나 Git에 올리지 않는다.
2. 저장소 루트에서 `python3 scripts/download_food_data.py recipes`를 실행한다. 식품원재료 정보는 `python3 scripts/download_food_data.py ingredients`, 둘 다 받으려면 `python3 scripts/download_food_data.py all`을 실행한다. Windows에서는 `python3` 대신 `py` 또는 `python`을 쓴다.
3. 중간에 멈추면 같은 명령을 다시 실행한다. 시작할 때마다 API에 현재 전체 건수를 한 번 요청해 저장본과 비교하고, 같으면 정상 저장된 페이지를 건너뛴다. 마지막에 `Complete ...: 저장 건수/API 전체 건수`가 같으면 완료다.

응답 JSON은 수정 없이 `scripts/output/recipes/`와 `scripts/output/ingredients/`에 페이지별로 저장한다. 이 폴더와 `scripts/.env`는 Git에서 제외된다. 파일을 임의로 수정하거나 삭제하면 건수 검증이 실패할 수 있다. 데이터가 수집 중 바뀌어 전체 건수가 달라졌다면 출력 폴더의 해당 서비스 페이지만 지우고 다시 받는다.

레시피 서비스 `COOKRCP01`에는 메뉴명, 재료정보, 만드는 법, 이미지 경로, 요리 종류와 방법이 있다. 원재료 서비스 `I1020`에는 원재료명과 이명(`RAWMTRL_NCKNM`)이 있다. 이 스크립트는 영양성분 DB를 받지 않는다.

식품안전나라 API 문서에는 한 요청 최대 1,000건, 증분 조건 없이 시간당 100회, 06~19시 인증키·서비스별 최대 300회, 파일 다운로드 일 10회 제한이 나온다. 일일 총 API 호출 한도는 별도로 명시되지 않았다. 오류가 나면 멈추며 자동 재시도하지 않아 호출 수를 더 쓰지 않는다. 서비스 메타정보의 `API호출제한`은 레시피 1,000, 원재료 500으로 표시되지만 기간과 의미가 명시되지 않아 일일 한도로 가정하지 않는다.

- [레시피 API 문서](https://www.foodsafetykorea.go.kr/api/newDatasetDetail.do?svc_no=COOKRCP01)
- [식품원재료 API 문서](https://www.foodsafetykorea.go.kr/api/openApiInfo.do?menu_grp=MENU_GRP31&menu_no=661&show_cnt=10&start_idx=1&svc_no=I1020)
