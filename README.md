# fridge-mate (냉장고를 부탁해)

영수증이나 재료 사진을 찍으면 냉장고에 자동으로 등록하고, 소비기한이 다가오면 알려 주고, 지금 있는 재료로 만들 수 있는 레시피를 추천하는 모바일 웹앱이다. 식재료를 직접 관리하는 20대 1인 가구를 위해 만든다.

## 구성

| 폴더 | 내용 | 기술 |
|---|---|---|
| `web/` | 화면과 일반 서버 | Next.js, Tailwind CSS, shadcn/ui, Vercel |
| `ai-server/` | 영수증·식재료 사진 인식 | FastAPI, PaddleOCR, LLM·VLM API, Railway |
| `supabase/` | DB, 로그인, 사진 보관, 알림 예약 작업 | Supabase |
| `scripts/` | 레시피 데이터 수집과 정리 | Python |

## 문서

- [설계 문서](docs/설계_문서.md): 무엇을 어떻게 만들기로 했는지
- [AGENTS.md](AGENTS.md): 개발할 때 지킬 규칙
- [시작 가이드](docs/시작_가이드.md): 저장소 받기부터 앱 띄우기까지
- [협업 가이드](docs/협업_가이드.md): 브랜치, PR, 리뷰, 합치기
- [AI 코딩 가이드](docs/AI_코딩_가이드.md): Issue를 AI 코딩 도구로 작업해서 PR까지

## 진행 상황

Layer 1(핵심 흐름이 한 바퀴 도는 버전)을 만들고 있다.
