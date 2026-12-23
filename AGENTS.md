# AGENTS.md

이 파일은 AI 코딩 도구(Cursor, Claude Code, Codex 등)와 팀원이 같이 지키는 규칙이다. 어떤 도구를 쓰든 작업 전에 이 파일을 읽게 설정한다.

자세한 설계는 [docs/설계_문서.md](docs/설계_문서.md)에 있다. 이 파일과 설계 문서가 다르면 설계 문서를 따르고, 이 파일을 고친다.

## 이 저장소

냉장고를 부탁해(fridge-mate)는 식재료 등록, 소비기한 관리, 보유 재료 기반 레시피 추천을 하는 모바일 웹앱(PWA)이다.

```
fridge-mate/
├── AGENTS.md        이 파일
├── CLAUDE.md        Claude Code가 이 파일을 읽게 연결해 둔 파일
├── DESIGN.md        화면 디자인 규칙
├── docs/            설계 문서, 시작 가이드, 협업 가이드, 디자인 시안(design/)
├── web/             Next.js. 화면과 일반 서버(로그인 확인, 저장, 레시피 추천 계산)
├── ai-server/       FastAPI. 영수증 인식(PaddleOCR + LLM), 식재료 사진 인식(VLM)
├── supabase/        DB 마이그레이션, 초기 데이터, 알림 예약 작업
└── scripts/         레시피 수집, 재료 나누기처럼 한 번 돌리는 Python 작업
```

## 실행 방법

프로젝트가 만들어지는 대로 채운다.

| 폴더 | 명령 | 메모 |
|---|---|---|
| web | `npm install` 후 `npm run dev` | 키는 `web/.env.local`에 넣는다. 받는 방법은 `docs/시작_가이드.md` 6-2. Node 20 이상 |
| web 검사 | `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` | PR을 올리기 전에 네 개가 모두 통과해야 한다. `npm test`는 `web/tests`의 자동 테스트다 |
| DB 타입 | web 폴더에서 `npm run db:types` | 개발용 DB에서 `web/src/lib/supabase/database.types.ts`를 다시 만든다. 마이그레이션을 dev DB에 올린 뒤 실행하고 같은 PR에 넣는다. 처음 한 번 `npx supabase login`이 필요하다 |
| DB 마이그레이션 | 저장소 맨 위 폴더에서 `npx supabase db push --remote` | `npx supabase link --project-ref`로 개발용 DB에 연결해 둔 상태에서 한다. 먼저 `--dry-run`으로 올라갈 파일을 확인한다. 베타용 DB에는 관리자만 올리고, 연결을 바꾸지 않고 `--remote=<베타용 ref>`로 지정한다 (`supabase/README.md` "베타용 DB") |
| ai-server | ai-server 폴더에서 `docker compose up --build` | `.env.example`을 복사해 `ai-server/.env`를 먼저 만든다. `localhost:8000/health`가 응답하고 `/docs`에 API 문서가 뜬다. 순서는 `docs/시작_가이드.md` 7장. FE/BE는 Railway에 올라간 가짜 응답 서버를 쓰고, 로컬 실행은 AI팀만 한다 |
| ai-server 시험 | ai-server 폴더에서 `python -m unittest discover -s tests` | 파이썬 기본 `unittest`를 쓴다. requirements.txt를 설치한 가상환경에서 돌린다 (처음 한 번 `python -m venv .venv` 후 `.venv`의 pip로 `pip install -r requirements.txt`). PaddleOCR 없이 돌리면 OpenCV가 필요한 시험만 건너뛴다. 전부 돌리려면 Docker 안에서 `docker run --rm -v "${PWD}/tests:/app/tests:ro" ai-server-ai-server python -m unittest discover -s tests` |

## 꼭 지킬 규칙

### 화면 디자인

- 화면을 만들거나 모양을 바꾸기 전에 [DESIGN.md](DESIGN.md)를 먼저 읽고 그대로 따른다.
- 불필요한 보조 라벨과 설명을 넣지 않는다. 레이아웃이 설명하게 한다. 지워도 잃는 정보가 없는 글자는 지운다.
- 화면 문구에 `~예요`, `~가 있어요`, `~해 보세요` 같은 해요체 안내 문장을 쓰지 않는다.
- 화면을 넘기기 전에 DESIGN.md 7장 점검표를 확인한다.

### 비밀 키

- API 키와 비밀 값은 서버 코드에서만 쓴다. 화면 코드(브라우저에서 도는 코드)에서 `SUPABASE_SECRET_KEY`, `AI_SERVER_SECRET`, `VAPID_PRIVATE_KEY`, LLM·VLM 키를 쓰지 않는다.
- `NEXT_PUBLIC_`으로 시작하는 환경 변수는 브라우저에 그대로 노출된다. 여기에 비밀 값을 넣지 않는다.
- 실제 키가 든 `.env`, `.env.local`은 커밋하지 않는다. 새 키가 필요하면 `.env.example`에 이름만 추가한다.
- 영수증·식재료 사진, 설문 원본처럼 개인정보가 들 수 있는 파일은 커밋하지 않는다.

### 누가 무엇을 하나

- 화면은 AI 서버나 LLM을 직접 부르지 않는다. 항상 Next.js 서버를 거친다.
- AI 서버는 DB에 저장하지 않는다. 인식 결과만 돌려주고, 저장은 Next.js 서버가 한다.
- AI 서버는 요청 헤더 `X-AI-Server-Secret`에 붙은 비밀 값(`AI_SERVER_SECRET`)이 맞을 때만 응답한다. `/health`와 API 문서(`/docs`, `/redoc`, `/openapi.json`)만 예외다. 확인은 미들웨어(`ai-server/app/security.py`)가 요청 본문을 읽기 전에 하고, 새로 만든 주소도 자동으로 막힌다. 공개 주소를 늘릴 때만 `PUBLIC_PATHS`를 고친다. 새 라우터의 `dependencies`에 `Depends(verify_secret)`를 넣으면 `/docs`에 Authorize 표시가 붙는다.
- AI 서버의 422 응답에는 받은 값(`input`)을 다시 넣지 않는다. 사진 임시 주소에 접근 토큰이 들어 있기 때문이다.
- AI 서버는 우리 Supabase 프로젝트의 사진 임시 주소(signed URL)만 받는다. 다른 주소를 받아 가게 하지 않는다 (설계 문서 6-4).
- 레시피 추천은 Next.js 서버에서 계산한다. 추천할 때 LLM을 부르지 않는다.
- 사진은 화면에서 Supabase Storage로 바로 올린다. Next.js 서버를 거치지 않는다.

### DB

- 표나 칸을 바꿀 때는 `supabase/migrations/`에 마이그레이션 파일을 만든다. Supabase 대시보드에서 직접 고치지 않는다.
- 표가 바뀌면 `supabase gen types`로 TypeScript 타입을 다시 만든다.
- 사용자별 데이터가 있는 표에는 반드시 행 단위 보안(RLS)을 건다. 본인 데이터만 읽고 쓰게 한다.
- 다 먹거나 버린 재료는 지우지 않고 상태만 바꾼다. 원문(영수증 글자, 레시피 재료 원문)과 AI가 처음 준 결과도 지우지 않는다.

### 데이터 양식

- 데이터 양식은 설계 문서 6장을 따른다. 양식을 바꿀 때는 설계 문서 6장과 코드를 같은 PR에서 고친다.
- 식재료는 서버 안에서 사전 번호(`ingredient_id`)로 주고받는다. 이름 문자열로 비교하지 않는다.
- 분류, 보관 위치, 상태 같은 값은 설계 문서 6-3의 코드 값만 쓴다.
- 날짜는 `YYYY-MM-DD` 형식으로 쓴다.
- 모르는 값은 지어내지 말고 `null`로 둔다.

### 라이브러리

web (설치된 버전):

| 라이브러리 | 버전 | 메모 |
|---|---|---|
| Next.js | 16.5 | App Router, `src/` 폴더 사용 |
| React | 19.3 | |
| TypeScript | 5 | |
| Tailwind CSS | 4.3 | 설정 파일 없이 `src/app/globals.css`에서 설정한다 |
| shadcn/ui | 4.24 | 기본 부품은 Base UI 기반이다 (Radix 아님). 부품은 `npx shadcn@latest add 이름`으로 추가한다 |
| cn | 0.5 | 클래스 이름 합치기. clsx와 tailwind-merge 대신 쓴다 |
| lucide-react | | 아이콘 |
| @supabase/supabase-js | 2.120 | DB, 로그인, 사진 보관함 |
| @supabase/ssr | 0.12 | Next.js에서 로그인 쿠키를 다루는 Supabase 연결 |
| server-only | 0.0.1 | 서버 전용 파일을 화면 코드에서 불러오면 빌드가 실패하게 한다 |
| web-push | 4.0 | 알림(Web Push) 보내기. 서버에서만 쓰고 `web/src/lib/push/send.ts`에서만 부른다 |

Supabase 연결은 `web/src/lib/supabase/`에서만 만든다. 화면 코드는 `client.ts`, 서버 코드는 기본으로 `server.ts`를 쓴다. 비밀 열쇠를 쓰는 `admin.ts`는 RLS를 건너뛰니 꼭 필요할 때만 쓰고, 사용자 데이터를 다룰 때는 `user_id` 조건을 코드에서 직접 건다.

Supabase CLI는 설치하지 않고 `npx supabase`로 쓴다 (3.5).

ai-server (설치된 버전, `ai-server/requirements.txt`에 고정):

| 라이브러리 | 버전 | 메모 |
|---|---|---|
| Python | 3.12 | Docker 이미지 `python:3.12-slim`. PaddleOCR(paddlepaddle 3.2)이 지원하는 3.9~3.13 안에서 고른다 |
| FastAPI | 0.165.2 | 앱 코드는 `ai-server/app/`. `/docs`에 API 문서가 자동으로 생긴다 |
| Pydantic | 2.14.4 | 인식 요청과 결과 양식(설계 문서 6-4)을 `ai-server/app/schemas.py`에 정의한다 |
| uvicorn | 0.56.0 | FastAPI 실행. 포트는 환경 변수 `PORT`를 따른다 (Railway가 정해 준다) |
| paddlepaddle | 3.2.2 | PaddleOCR이 쓰는 CPU 빌드. oneDNN(CPU 가속)을 켜서 쓴다. 3.3.1은 oneDNN을 켜면 PP-OCRv5에서 오류가 나서 올리지 않는다 (#79, #128) |
| PaddleOCR | 3.8.0 | 영수증 글자 읽기는 `ai-server/app/ocr.py`에서만 한다. 모델(`PP-OCRv5_mobile_det`, `korean_PP-OCRv5_mobile_rec`)과 설정은 `ai-server/app/ocr_models.py`에 있고, Docker 이미지를 만들 때 받아 둔다. 가짜 응답 모드에서는 불러오지 않는다 |

설정은 환경 변수에서 `ai-server/app/config.py`로만 읽는다. 이름은 `ai-server/.env.example`을 따른다.

이 목록에 없는 라이브러리는 마음대로 추가하지 않는다. 꼭 필요하면 PR 설명에 이유를 적고 팀의 동의를 받는다.

`web/AGENTS.md`는 Next.js가 자동으로 만들고 관리하는 파일이다. 지우거나 고치지 않는다. Next.js 16은 예전 버전과 달라진 점이 많으니, AI 도구는 코드를 쓰기 전에 그 파일의 안내대로 `web/node_modules/next/dist/docs/`를 먼저 확인한다.

## 작업 방식

- `develop`에서 `타입/작업이름` 브랜치를 만들고, `develop`으로 PR을 보낸다. `main`과 `develop`에 직접 push하지 않는다.
- PR은 기능 하나 단위로 작게 만든다. GitHub Issue 하나에 PR 하나가 기본이다.
- 브랜치 이름 예: `feat/receipt-upload`, `fix/expiry-calc`, `docs/pr-title-rule`
- 설계 문서에 없는 것을 정해야 하면 추측해서 만들지 말고, PR이나 Issue에 질문으로 남긴다.

### PR 제목과 커밋 메시지

PR은 "Squash and merge"로만 합친다 (저장소 설정으로 강제돼 있다). develop을 main에 합칠 때와, 그 전에 main 기록을 develop에 한 번 잇는 PR만 예외로 merge commit을 쓴다 (`docs/시작_가이드.md` 10-4). PR 안의 커밋들이 develop에는 커밋 하나로 들어가고, 그 커밋 메시지가 PR 제목이 된다. 그래서 규칙은 PR 제목에만 건다. 작업 중 커밋 메시지는 자유롭게 써도 된다.

PR 제목 형식:

```
타입(범위): 무엇을 했는지 [작업번호]
```

예:

- `feat(web): 인식 결과 확인 화면 추가 [ADD-5]`
- `fix(db): 소비기한 없는 품목 저장 실패 수정`
- `docs: PR 제목 규칙 추가`

| 타입 | 언제 쓰나 |
|---|---|
| `feat` | 새 기능 |
| `fix` | 버그 수정 |
| `design` | 기능은 그대로 두고 화면 모양만 바꿈 |
| `refactor` | 동작은 그대로 두고 코드 구조만 바꿈 |
| `docs` | 문서 |
| `chore` | 설정, 라이브러리, 저장소 관리 |
| `ci` | 자동 검사, 배포 설정 |

- 범위는 건드린 폴더다: `web`, `ai`, `db`, `data`. 여러 곳이거나 해당 없으면 생략한다.
- 설명은 한국어로 짧게, "~ 추가", "~ 수정"처럼 끝낸다.
- 작업 번호(Layer 작업 목록의 `ADD-5` 같은 것)가 있으면 맨 뒤에 `[ADD-5]`로 붙이고, 없으면 생략한다. 타입이 맨 앞에 와야 해서 번호를 앞에 두지 않는다.
- 브랜치 이름의 타입과 PR 제목의 타입을 맞춘다.
- Issue와는 PR 본문의 `closes #번호`로 연결한다. 합치면 GitHub가 제목 끝에 PR 번호 `(#12)`를 자동으로 붙인다.
