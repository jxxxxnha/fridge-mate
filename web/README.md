## 주소 목록

다른 FE 작업도 이 주소를 쓴다. 바꿀 때는 이 표도 같이 고친다.

| 주소 | 화면 | 탭 바 | 폴더 |
|---|---|---|---|
| `/` | 냉장고(`/fridge`)로 보낸다 | | `src/app/page.tsx` |
| `/home` | 홈 (닫힌 냉장고 문) | 있음. 앱을 열고 처음 보는 홈에서는 숨김 (`src/lib/first-home.ts`) | `src/app/(tabs)/home` |
| `/fridge` | 내 냉장고 · 냉장고 안 장면. 냉장·냉동 재료를 선반에 놓고 임박·지난 재료에 남은 날을 단다. 한 장(냉동 3칸, 냉장 11칸)보다 많으면 다음 장에 이어서 놓고 옆으로 넘겨 본다. 재료를 누르면 재료 상세, 위 [냉장고 \| 실온 \| 목록]은 `/fridge/room`과 `/fridge/list`, [냉장고 털기]는 완료 창의 [요리하러 가기]로 추천 목록에 간다. `added=1`이면(등록을 마치고 올 때) 넣은 지 10분 안인 재료가 있는 장을 펴서 그 재료가 튀어나오고, 주소에서 `added`를 지운다 | 있음 | `src/app/(tabs)/fridge` |
| `/fridge/room` | 내 냉장고 · 실온 칸 장면. 실온 재료를 선반에 놓는다. 한 장은 16칸이고 나머지는 `/fridge`와 같다. 실온 재료를 등록하면 `added=1`로 여기에 온다 (`src/lib/after-register.ts`) | 있음 | `src/app/(tabs)/fridge/room` |
| `/fridge/list` | 내 냉장고 목록. `tab`은 `fridge`·`freezer`·`room`, 없으면 전체. 위 검색칸은 재료 이름과 별명으로 거르고 주소에 남기지 않는다. 홈의 "오늘 먹을 것" 메모를 누르거나 요리 완료 뒤의 냉털 티켓을 닫으면 여기로 온다 | 있음 | `src/app/(tabs)/fridge/list` |
| `/recipes` | 레시피 | 있음 | `src/app/(tabs)/recipes` |
| `/my?month=YYYY-MM` | 마이페이지. 프로필, 이번 달 냉털 성공, 소비 기록 캘린더, 재료 설정 카드(편집은 `/my/ingredients`), 메뉴. `month`는 캘린더가 보여 줄 달이고, 없거나 틀리면 이번 달이다. 이번 달보다 뒤면 이번 달로, 가입한 달보다 앞이면 가입한 달로 맞춘다. 달을 넘기면 주소만 바꾸고(방문 기록은 쌓지 않아서 뒤로 가기는 마이페이지 전 화면으로 간다) 캘린더만 다시 그린다 | 있음 | `src/app/(tabs)/my` |
| `/my/consent` | 사진 보관 동의. 동의한 사람은 동의한 날과 문구를 다시 보고, 아직인 사람은 [동의]를 누른다. 마이페이지의 메뉴에서 온다 | 없음 | `src/app/(no-tabs)/my/consent` |
| `/add` | 등록 방식 선택 | 없음 | `src/app/(no-tabs)/add` |
| `/add/photo?source_type=receipt`, `=photo`, `=order_capture` | 사진 찍기와 올리기, 분석 중, 인식 실패. 분석이 끝나면 인식 결과 확인으로 바뀐다. 분석 중에 X를 누르면 `/add`로 돌아가고 늦게 온 결과는 버린다 | 없음 | `src/app/(no-tabs)/add/photo` |
| `/add/review/{recognitions.id}` | 인식 결과 확인. 저장하면 `/fridge?added=1`로, 모두 실온 재료면 `/fridge/room?added=1`로 간다. [다시 찍기](주문내역 캡처는 [다시 고르기])는 같은 종류의 `/add/photo`로 간다. 남의 기록은 "기록 없음", 이미 저장한 기록은 "저장됨"이다 | 없음 | `src/app/(no-tabs)/add/review/[id]` |
| `/add/manual` | 직접 입력. "저장"은 `/fridge?added=1`로, 마지막에 저장한 재료가 실온이면 `/fridge/room?added=1`로 간다 | 없음 | `src/app/(no-tabs)/add/manual` |
| `/fridge/{inventory.id}` | 재료 상세와 수정. "저장"하면 왔던 화면(냉장고 안, 실온 칸, 목록)으로 돌아간다. 남의 재료, 다 먹음·버림 재료는 "찾을 수 없음" | 없음 | `src/app/(no-tabs)/fridge/[id]` |
| `/login?next=/돌아갈주소` | 카카오·구글 로그인. `next`가 없으면 로그인 뒤 `/fridge`로 간다. 이미 로그인했으면 `next`로 보낸다 (없으면 `/fridge`) | 없음 | `src/app/(no-tabs)/login` |
| `/auth/callback` | 화면 없음. 로그인을 마치고 돌아오는 주소 (Supabase Redirect URLs에 등록된 주소여야 한다) | - | `src/app/auth/callback` |
| `/onboarding` | 온보딩 (기본 양념, 못 먹는 재료). 로그인했는데 `profiles.onboarded_at`이 비어 있으면 `/auth/callback`이 `/onboarding?next=원래주소`로 보낸다. 마치면 `next`(없으면 `/fridge`)로 가고, 이미 마쳤거나 `profiles` 행이 없으면 바로 `next`로 보낸다. `next`에 온보딩 주소는 받지 않는다. 온보딩을 마치지 않았으면 냉장고(`/fridge`)를 열 때도 여기로 보낸다 (`src/app/(tabs)/fridge/layout.tsx`) | 없음 | `src/app/(no-tabs)/onboarding` |

- `/login`과 `/auth/callback`만 로그인 없이 들어올 수 있다. 나머지 화면은 로그인하지 않았으면 `/login?next=원래주소`로 보내고, `/api/...`는 401을 돌려준다 (`src/proxy.ts`). 새 화면과 API는 따로 할 일 없이 막힌다. 공개 주소를 늘릴 때만 `PUBLIC_PATHS`를 고친다.
- Server Action(`"use server"` 함수)은 proxy가 막지 않는다. 새 Server Action은 액션 안에서 `getUser()`로 로그인을 직접 확인한다 (예: `src/app/(no-tabs)/add/manual/actions.ts`).
- 탭 바가 있는 화면은 `src/app/(tabs)/`, 없는 화면(등록 흐름, 로그인, 온보딩)은 `src/app/(no-tabs)/`에 둔다. 괄호 폴더 이름은 주소에 들어가지 않는다.
- 등록 버튼(오른쪽 아래 +)은 IA대로 홈과 내 냉장고에만 보이고 `/add`로 간다. 앱을 열고 처음 보는 홈에서는 탭 바와 함께 숨긴다. `/add`의 닫기(X)는 왔던 화면으로 돌아가고, 돌아갈 기록이 없으면 `/`(첫 화면)로 간다.
- `/add/photo`의 `source_type`은 무엇을 등록하는 사진인지를 나타낸다. DB `recognitions.source_type`과 같은 값(`receipt`, `photo`, `order_capture`)을 쓴다. `/add/photo`와 `/add/manual`의 뒤로 가기는 돌아갈 기록이 없으면 `/add`로 간다.

---

This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
