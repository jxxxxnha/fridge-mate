# AGENTS.md

이 파일은 AI 코딩 도구(Cursor, Claude Code, Codex 등)와 팀원이 같이 지키는 규칙이다. 어떤 도구를 쓰든 작업 전에 이 파일을 읽게 설정한다.

자세한 설계는 [docs/설계_문서.md](docs/설계_문서.md)에 있다. 이 파일과 설계 문서가 다르면 설계 문서를 따르고, 이 파일을 고친다.

## 이 저장소

냉장고를 부탁해(fridge-mate)는 식재료 등록, 소비기한 관리, 보유 재료 기반 레시피 추천을 하는 모바일 웹앱(PWA)이다.

```
fridge-mate/
├── AGENTS.md        이 파일
├── docs/            설계 문서
├── web/             Next.js. 화면과 일반 서버(로그인 확인, 저장, 레시피 추천 계산)
├── ai-server/       FastAPI. 영수증 인식(PaddleOCR + LLM), 식재료 사진 인식(VLM)
├── supabase/        DB 마이그레이션, 초기 데이터, 알림 예약 작업
└── scripts/         레시피 수집, 재료 나누기처럼 한 번 돌리는 Python 작업
```

## 실행 방법

프로젝트가 만들어지는 대로 채운다.

| 폴더 | 명령 | 메모 |
|---|---|---|
| web | `npm install` 후 `npm run dev` | 키는 `vercel env pull .env.local`로 받는다. Node 20 이상 |
| web 검사 | `npm run lint`, `npm run typecheck`, `npm run build` | PR을 올리기 전에 세 개가 모두 통과해야 한다 |
| ai-server | (FastAPI 생성 후 채움) | FE/BE는 Railway에 올라간 가짜 응답 서버를 쓰고, 로컬 실행은 AI팀만 한다 |

## 꼭 지킬 규칙

### 비밀 키

- API 키와 비밀 값은 서버 코드에서만 쓴다. 화면 코드(브라우저에서 도는 코드)에서 `SUPABASE_SECRET_KEY`, `AI_SERVER_SECRET`, LLM·VLM 키를 쓰지 않는다.
- `NEXT_PUBLIC_`으로 시작하는 환경 변수는 브라우저에 그대로 노출된다. 여기에 비밀 값을 넣지 않는다.
- 실제 키가 든 `.env`, `.env.local`은 커밋하지 않는다. 새 키가 필요하면 `.env.example`에 이름만 추가한다.
- 영수증·식재료 사진, 설문 원본처럼 개인정보가 들 수 있는 파일은 커밋하지 않는다.

### 누가 무엇을 하나

- 화면은 AI 서버나 LLM을 직접 부르지 않는다. 항상 Next.js 서버를 거친다.
- AI 서버는 DB에 저장하지 않는다. 인식 결과만 돌려주고, 저장은 Next.js 서버가 한다.
- AI 서버는 요청에 붙은 비밀 값(`AI_SERVER_SECRET`)이 맞을 때만 응답한다.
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

정해졌지만 아직 설치하지 않은 것: Supabase JS (web), FastAPI, Pydantic, PaddleOCR (ai-server). 설치하면 위 표에 버전을 적는다.

이 목록에 없는 라이브러리는 마음대로 추가하지 않는다. 꼭 필요하면 PR 설명에 이유를 적고 팀의 동의를 받는다.

`web/AGENTS.md`는 Next.js가 자동으로 만들고 관리하는 파일이다. 지우거나 고치지 않는다. Next.js 16은 예전 버전과 달라진 점이 많으니, AI 도구는 코드를 쓰기 전에 그 파일의 안내대로 `web/node_modules/next/dist/docs/`를 먼저 확인한다.

## 작업 방식

- `develop`에서 `feat/기능이름` 브랜치를 만들고, `develop`으로 PR을 보낸다. `main`과 `develop`에 직접 push하지 않는다.
- PR은 기능 하나 단위로 작게 만든다. GitHub Issue 하나에 PR 하나가 기본이다.
- 브랜치 이름 예: `feat/receipt-upload`, `fix/expiry-calc`
- 설계 문서에 없는 것을 정해야 하면 추측해서 만들지 말고, PR이나 Issue에 질문으로 남긴다.
