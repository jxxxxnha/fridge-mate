# 디자인 시안

화면을 만들 때 보는 시안 자료다. 앱이 쓰는 파일은 여기가 아니라 `web/public/`과 `web/src/`에 있다.

시안 캔버스: https://claude.ai/artifact/TJ7jnQfEP2txCuswEr8r5W

| 폴더 | 작업 | 화면 |
|---|---|---|
| [ingredient](ingredient/ingredient-design-spec.md) | DESIGN-1 (#161) | 재료 카드, 재료 검색 입력 |
| [register-flow](register-flow/register-flow-design-spec.md) | DESIGN-2 (#162) | 등록 방식 선택, 직접 입력, 사진 올리기, 분석 중, 인식 결과 확인, 인식 실패 |
| [fridge-recipe](fridge-recipe/fridge-recipe-design-spec.md) | DESIGN-3 (#163) | 냉장고 목록, 재료 상세, 레시피, 요리 완료, 온보딩, 홈 |

서로 다르면 [DESIGN.md](../../DESIGN.md), 아래 표, 시안 문서 순서로 따른다.

## 시안과 다르게 정한 것

| 시안 | 정한 것 | 이유 |
|---|---|---|
| 재료 검색 입력 글자 15px | 16px | 더 작으면 아이폰이 칸을 누를 때 화면을 확대한다 |
| 입력 칸과 흰 버튼 테두리 `#DCE4E3` | `#B9C5C3` (`--line-strong`) | 밝은 배경에서 흰 칸이 잘 구분되지 않는다. 목록 구분선은 시안 그대로다 |
| 화면 배경 위 경고 글자 `#B5501A` | `#A84817` (`--warn-strong`) | 배경 아래쪽 회색에서 글자 대비가 4.5:1에 못 미친다 |
| 05 등록 방식마다 설명 한 줄, 06 아래 안내 한 줄 | 넣지 않음 | DESIGN.md 1장 |
| 06 자주 넣는 재료: 달걀, 두부, 양파, 대파, 우유, 애호박 | 양파, 대파, 감자, 마늘, 애호박, 무 | 모두에게 똑같이 보여서 알레르기가 흔한 재료를 뺐다 |
| 받은 SVG 아이콘 | 모양이 비슷한 lucide | DESIGN.md 3장 |

## 받은 자료에서 바꾼 것

- 그림을 webp로 바꿔 용량을 줄였다. 문서와 HTML 안의 파일 이름도 같이 바꿨다.
- 글꼴 파일을 뺐다. SUITE는 `web/src/app/fonts/`의 파일을 쓴다. 손글씨 글꼴 2종은 눈누의 웹폰트 주소로 불러온다. 인터넷이 끊기면 그 글자는 기본 글꼴로 보인다.

`fridge-recipe/`의 HTML은 저장소 맨 위 폴더에서 `npx serve .`를 실행한 뒤 `/docs/design/fridge-recipe/motion-demo/fridge-demo.html`처럼 연다.

## 그림 출처

재료 사진, 등록 방식 그림, 냉장고 문과 안쪽 배경, 자석, 메모지와 폴라로이드, 된장찌개 사진은 모두 AI로 직접 만든 그림이다.

## 손글씨 글꼴

냉장고 소품(메모, 폴라로이드, 날짜, 티켓 한 줄)에만 쓴다. 두 글꼴 모두 웹사이트에 쓸 수 있지만 **파일의 수정·복제·배포는 금지**다. 이 저장소는 공개라서 글꼴 파일을 커밋하지 않고, 쓰는 글자만 남겨 줄이지도 않는다. 아래 페이지의 웹폰트 주소로 불러온다. (2026-12-21 확인)

| 글꼴 | 제작 | 사용 조건 |
|---|---|---|
| 그리운 프롬솔 | 그리운 | https://noonnu.cc/font_page/1886 |
| 온글잎 박다현체 | 온글잎 (주)보이저엑스 | https://noonnu.cc/font_page/1541 |
