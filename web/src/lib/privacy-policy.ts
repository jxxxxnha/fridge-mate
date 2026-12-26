// 개인정보 처리방침 문구 (PRIV-3). 처리방침 화면(app/(no-tabs)/privacy/page.tsx)이 보여 준다.
// 문구는 docs/개인정보_문구.md "개인정보 처리방침"과 똑같이 둔다. 다르면 tests/privacy-policy.test.mjs가 실패한다.
// 바꿀 때는 그 문서와 같은 PR에서 고친다.
// 문서의 표는 칸 이름(정보·이용 목적 등)을 빼고 항목과 설명의 목록(list)으로 둔다. 휴대폰 폭에서 두 칸 표는 줄이 잘게 끊긴다.

export type PolicyBlock =
  | { kind: "text"; text: string }
  | { kind: "list"; items: readonly { term: string; detail: string }[] }

export type PolicySection = { title: string; blocks: readonly PolicyBlock[] }

export const PRIVACY_POLICY: readonly PolicySection[] = [
  {
    title: "수집·이용하는 정보",
    blocks: [
      {
        kind: "list",
        items: [
          {
            term: "카카오·구글 로그인 계정 정보와 이메일",
            detail: "로그인과 계정 관리. 카카오 계정 이메일은 로그인 과정에서 수집되지만 앱 기능에는 사용하지 않음",
          },
          {
            term: "닉네임, 알림 시각, 알림 시작 일수, 알림 켜기 설정, 사진 보관 동의 시각",
            detail: "사용자 설정, 알림, 동의 기록",
          },
          {
            term: "못 먹는 재료, 집에 있는 기본 양념 설정",
            detail: "온보딩, 제외 재료 반영과 레시피 추천. 못 먹는 재료 설정은 알레르기나 식습관을 드러낼 수 있음",
          },
          { term: "직접 입력한 식재료와 냉장고 정보", detail: "식재료 관리와 레시피 추천" },
          {
            term: "영수증·식재료 사진과 인식 결과, 영수증의 가게 이름·구매일·총액·품목별 가격",
            detail: "식재료 등록, 구매 정보 보관, 인식 오류 분석, 정확도 측정",
          },
          { term: "알림을 허용한 기기의 Web Push 구독 정보", detail: "소비기한 알림 발송" },
          { term: "서비스 이용 행동 기록", detail: "서비스 이용 분석과 기능 동작 기록" },
        ],
      },
      {
        kind: "text",
        text: "행동 기록에는 행동 종류, 추가 정보, 시각을 저장합니다. 등록 시작·완료(등록 방식, 시도 식별값, 등록 건수, 인식 대기 시간, 확인 화면의 추가·삭제·변경 내역), 인식 실패(등록 방식, 시도 식별값, 실패 종류, 걸린 시간), 앱 열기, 레시피 클릭(레시피 번호, 들어온 목록), 요리 완료(요청 식별값, 레시피 번호, 사용한 재료 번호·수량·단위·차감 방식), 재고 다 먹음·버림·되돌리기(재고 번호), 알림 발송(알림 식별값, 알린 재료 수)과 알림 클릭(알림 식별값)을 기록합니다. 수정 내역에는 바꾼 항목과 칸 이름만 남기고 변경 전후 값은 복사하지 않습니다.",
      },
    ],
  },
  {
    title: "사진과 AI 처리",
    blocks: [
      {
        kind: "text",
        text: "영수증 사진은 Supabase Storage에 보관하고 Railway의 AI 서버에서 읽습니다. AI 서버는 영수증 사진 자체를 Google Gemini API에 보내지 않습니다. 카드번호·전화번호·회원번호·주소를 가린 영수증 글자를 Google Gemini API에 보내 품목을 정리합니다. 식재료 사진은 인식을 위해 Google Gemini API에 보냅니다. 사진 보관에 동의하지 않으면 사진 업로드와 분석을 하지 않습니다.",
      },
    ],
  },
  {
    title: "사용하는 외부 서비스",
    blocks: [
      {
        kind: "list",
        items: [
          { term: "Supabase", detail: "로그인, 데이터베이스, 사진 보관, 알림 예약 작업" },
          { term: "Vercel", detail: "웹앱과 Next.js 서버 운영" },
          { term: "Railway", detail: "AI 서버 운영(싱가포르)" },
          { term: "Google Gemini API", detail: "개인정보를 가린 영수증 글자 정리, 식재료 사진 인식" },
          {
            term: "브라우저 푸시 서비스(예: Google, Apple)",
            detail: "소비기한 알림을 기기에 전달. 알림 문구에 재료 이름과 남은 날이 포함됨",
          },
        ],
      },
      {
        kind: "text",
        text: "카카오·구글 로그인 서비스는 로그인에 사용합니다. 국외로 보내는 정보는 아래 \"정보의 국외 이전\"에서 안내합니다.",
      },
    ],
  },
  {
    title: "정보의 국외 이전",
    blocks: [
      {
        kind: "text",
        text: "사진을 분석할 때 아래 두 곳으로 정보를 보냅니다. 먼저 Google Gemini API로 보내는 정보입니다.",
      },
      {
        kind: "list",
        items: [
          { term: "받는 곳", detail: "Google (계약 법인 Google Cloud Korea LLC)" },
          { term: "연락처", detail: "googlekrsupport@google.com" },
          { term: "보내는 정보", detail: "카드번호·전화번호·회원번호·주소를 가린 영수증 글자, 찍은 위치 같은 사진 정보를 뺀 식재료 사진" },
          { term: "나라", detail: "Google이나 대리인의 시설이 있는 나라. 특정 나라로 정해져 있지 않음" },
          { term: "보내는 때와 방법", detail: "사진을 분석할 때마다 AI 서버가 암호화된 통신(HTTPS)으로 보냄" },
          { term: "목적", detail: "영수증 품목 정리, 식재료 사진 인식" },
          {
            term: "보관 기간",
            detail: "55일. Google이 부정 사용을 찾고 막기 위해 보관하며, 문제로 표시된 내용은 권한 있는 Google 직원이 볼 수 있음",
          },
          { term: "학습 사용", detail: "제품 개선에 사용하지 않음. 정책 위반을 가려내는 모델의 학습에는 사용할 수 있음" },
        ],
      },
      { kind: "text", text: "다음은 Railway의 AI 서버로 보내는 정보입니다." },
      {
        kind: "list",
        items: [
          { term: "받는 곳", detail: "Railway Corporation (미국 회사)" },
          { term: "연락처", detail: "privacy@railway.com" },
          { term: "보내는 정보", detail: "영수증 사진, 식재료 사진. 영수증 사진은 글자를 가리기 전의 사진임" },
          { term: "나라", detail: "싱가포르" },
          { term: "보내는 때와 방법", detail: "사진을 분석할 때마다 AI 서버가 사진 보관함에서 암호화된 통신(HTTPS)으로 받음" },
          { term: "목적", detail: "영수증 글자 읽기와 개인정보 가리기, 식재료 사진 인식" },
          { term: "보관 기간", detail: "인식하는 동안만 사용. AI 서버는 사진과 영수증 글자를 파일이나 로그로 저장하지 않음" },
        ],
      },
      {
        kind: "text",
        text: "국외 이전을 원하지 않으면 사진 보관에 동의하지 않으면 됩니다. 동의하지 않으면 사진도 영수증 글자도 보내지 않습니다. 이때 사진으로 등록하는 기능은 사용할 수 없고, 직접 입력, 냉장고 관리, 레시피 추천은 사용할 수 있습니다.",
      },
    ],
  },
  {
    title: "보관과 삭제",
    blocks: [
      {
        kind: "text",
        text: "계정 정보와 사용자 설정, 못 먹는 재료·기본 양념 설정, 냉장고 정보, 알림 구독 정보는 계정을 이용하는 동안 보관하고 탈퇴 시 삭제합니다. 인식 결과와 행동 기록은 계정을 이용하는 동안 보관하고, 탈퇴하면 계정과의 연결을 끊어 누구의 기록인지 알 수 없게 한 뒤 남깁니다. 사진은 베타 기간 동안 보관하고 베타 종료 시 삭제합니다. 베타 기간 중 탈퇴하면 해당 계정의 사진을 삭제합니다. 인식에 실패했거나 결과를 저장하지 않은 사진도 같은 기준을 적용합니다.",
      },
      { kind: "text", text: "탈퇴 시 삭제하는 것과 익명으로 남기는 것은 다음과 같습니다." },
      {
        kind: "list",
        items: [
          {
            term: "삭제",
            detail:
              "계정, 닉네임·알림 설정·사진 보관 동의 시각, 못 먹는 재료·기본 양념 설정, 냉장고 정보, 알림 구독 정보, 영수증·식재료 사진",
          },
          {
            term: "익명으로 남김",
            detail: "인식 결과(영수증의 가게 이름·구매일·총액·품목별 가격 포함), 서비스 이용 행동 기록",
          },
        ],
      },
      {
        kind: "text",
        text: "익명으로 남기는 기록에서는 사용자 번호와 사진 보관 위치를 지웁니다. 남긴 기록은 서비스 이용 분석과 인식 정확도 측정에만 사용합니다. 다른 사용자의 데이터는 삭제하지 않습니다.",
      },
    ],
  },
]

/**
 * 문서의 마지막 칸 "문의". 팀 공동 이메일을 아직 만들지 않아서 email이 비어 있고, 비어 있으면 화면에서 칸째 뺀다.
 * 이메일을 만들면 여기 email과 문서의 자리 표시를 같은 PR에서 바꾼다
 */
export const PRIVACY_CONTACT: { title: string; label: string; email: string | null } = {
  title: "문의",
  label: "개인정보 열람·수정·삭제 및 처리방침 문의",
  email: null,
}
