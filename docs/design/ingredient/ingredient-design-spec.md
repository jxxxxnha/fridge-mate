# 재료 카드 · 재료 검색 입력 디자인 시안 (Layer 2)

> 이 시안과 다르게 정한 것은 [docs/design/README.md](../README.md)에 있다. 서로 다르면 그쪽을 따른다.

- 시안 링크 (v6 캔버스): https://claude.ai/artifact/TJ7jnQfEP2txCuswEr8r5W
- 이 문서는 시안에서 두 부품의 값만 뽑아 적은 것. 기능은 바꾸지 않고 모양만 맞춘다.
- 참고 그림 (`screens/`)
  - `00_design_rules.webp`: 디자인 규칙 전체 (색 · 글자 · 남은 날 표시 · 입력·선택 견본)
  - `02-1_fridge_list.webp`, `06_manual.webp`, `14_onboarding_ban.webp`, `07-1_scan_result.webp`, `10_settings.webp`: 이 부품을 쓰는 화면
- 숫자(크기·색·간격)는 그림보다 **이 문서가 기준**이다. 그림은 전체 느낌 확인용.

## 1. 공통 값 (토큰)

| 이름 | 값 | 쓰는 곳 |
|---|---|---|
| ink | `#1A1F1E` | 본문 글자, 재료 이름 |
| sub | `#5D6666` | 보조 글자 (수량), 4일 이상 남음 |
| muted | `#6B7473` | "추정" 표시, 소비기한 모름 |
| line | `#DCE4E3` | 구분선, 입력칸 테두리 |
| warn | `#B5501A` | 지남 · 오늘까지 |
| main | `#467C1A` | 메인 그린 (버튼, 선택 상태) |
| main-tint | `#EEF6DC` | 선택된 칸 바탕 |
| radius | `6px` | 모든 모서리 |
| font | `SUITE` (variable, 300–900) | 전체. 파일: `fonts/SUITE-Variable.ttf` |

**유리·광택 효과는 쓰지 않는다.** (`backdrop-filter`, 안쪽 그림자, 그라데이션 없음)

## 2. 재료 카드 `ingredient-card.tsx`

카드 상자 없이 **구분선만 있는 한 줄 목록**이다. (재료마다 테두리·배경·그림자 없음)

```
[사진 44] 이름 15/600 ink              [남은 날]
          수량 12/400 sub
──────────────────────────────────── 1px line
```

| 부분 | 값 |
|---|---|
| 줄 | `display:flex; align-items:center; gap:12px; min-height:60px; padding:6px 4px 6px 0; border-bottom:1px solid #DCE4E3;` 배경 없음 |
| 목록 | 줄 사이 간격 `0` (구분선으로만 나눔) |
| 사진 | 44×44, `object-fit:contain`, `filter: drop-shadow(0 3px 3px rgba(0,0,0,.16))` (배경 없는 재료 누끼 이미지) |
| 이름 | 15px / 600 / ink |
| 수량 | 12px / 400 / sub, 이름과 간격 2px |
| 남은 날 | 오른쪽 끝, 13px (아래 표) |

### 남은 날 표기 (FIX-3 #165 와 맞출 것)

| 상태 | 글자 예 | 색 | 굵기 |
|---|---|---|---|
| 지남 | `1일 지남` | warn `#B5501A` | 700 |
| 오늘 | `오늘까지` | warn `#B5501A` | 700 |
| 1~3일 | `3일 남음` | ink `#1A1F1E` | 700 |
| 4일 이상 | `6일 남음` | sub `#5D6666` | 600 |
| 모름 | `소비기한 모름` | muted `#6B7473` | 600 |

- 앱이 계산한 날짜(포장지 날짜 아님)에는 앞에 **`추정`**을 붙인다: 11px / 600 / muted, 오른쪽 여백 4px. 예: `추정 2일 남음`

## 3. 재료 검색 입력 `ingredient-search.tsx`

| 부분 | 값 |
|---|---|
| 칸 | `height:44~46px; border-radius:6px; background:#FFFFFF; border:1px solid #DCE4E3; box-shadow:none; display:flex; align-items:center;` |
| 돋보기 아이콘 | 20px, 선 굵기 1.8, 색 sub, 왼쪽 여백 12px |
| 입력 글자 | 15px / 500 / ink, 좌우 안쪽 여백 14px, 테두리·배경 없음 |
| 안내 글자 | 예: `재료 검색`, `예: 두부, 애호박` (색 muted) |
| 포커스 | 테두리만 main `#467C1A` 1px→1.5px 정도 (시안엔 없음, 접근성용 최소 처리) |

### 같이 쓰이는 선택 칩 (직접 입력 "자주 넣는 재료")
- `height:36px; padding:0 14px; border-radius:6px; background:#FFF; border:1px solid #DCE4E3; font 14px/500`

## 4. 화면별 확인 (깨지지 않는지)

- 02-1 냉장고 목록: 카드 목록 + 검색칸
- 06 직접 입력: 검색칸 + 칩
- 14 온보딩(못 먹는 재료): 검색칸
- 07-1 인식 결과 확인: 재료 줄 (영수증 모양 안이라 배경은 그 화면 것을 따름)
- 가로 375px에서 이름이 길면 `min-width:0` + 말줄임(…)으로 남은 날 글자를 밀어내지 않게

## 5. 글꼴 넣기

- 프로젝트에 SUITE가 없으면 `fonts/SUITE-Variable.ttf`를 프로젝트 글꼴 폴더에 넣고 전역 글꼴로 지정한다 (Next.js면 `next/font/local`, 아니면 `@font-face`).
- 굵기는 variable이라 300~900을 한 파일로 쓴다.
