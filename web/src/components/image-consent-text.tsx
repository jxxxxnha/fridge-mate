import { PrivacyPolicyLink } from "@/components/privacy-policy-link";

// 사진 보관 동의 문구 상자 (PRIV-2, 시안 12). 동의 화면(/consent), 마이페이지의 동의 화면(/my/consent), 온보딩 첫 단계가 같이 쓴다.
// 글자 크기와 행간을 여기서만 정해서 세 화면이 늘 같다. 긴 글이라 낱말 중간에서 줄을 바꾸지 않는다.
// 문구는 docs/개인정보_문구.md "동의 화면 문구"와 똑같이 둔다. 바꿀 때는 그 문서와 같은 PR에서 고친다.
// 가리는 항목, AI 업체, 보관 기간, 학습 사용 여부는 처리방침(lib/privacy-policy.ts)에 있는 내용만 쓴다. 처리방침이 바뀌면 여기도 같이 고친다.
// 모르면 사용자가 손해를 보는 내용이라 DESIGN.md 1장의 "설명을 넣어도 되는 경우"에 든다.
// 문구 아래에 처리방침 링크를 둔다 (PRIV-3). 온보딩에서 갔다가 뒤로 오면 동의 단계(첫 단계)로 돌아온다.
export function ImageConsentText() {
  return (
    <div className="flex flex-col gap-3 rounded-sm border border-line bg-background px-4 pt-4 pb-1 text-[13px] leading-[1.65] text-pretty break-keep">
      <p>
        영수증과 식재료 사진은 베타 기간 동안 보관합니다. 인식 오류의 원인을 찾고 정확도를
        측정하는 데 사용하며, 베타가 끝나면 삭제합니다. 탈퇴하면 베타 기간 중이라도 내 사진을
        삭제합니다. 인식에 실패하거나 결과를 저장하지 않은 사진도 보관·삭제 범위에 포함됩니다.
      </p>
      <p>
        영수증과 식재료 사진은 분석할 때 싱가포르에 있는 AI 서버로 보냅니다. 영수증은 이
        서버에서 카드번호, 전화번호, 주소 같은 개인정보를 가린 글자만 Google의 AI
        서비스(Gemini API)로 보내고, 사진 자체는 보내지 않습니다. 식재료 사진은 Gemini API로
        보냅니다.
      </p>
      <p>
        Gemini API로 보낸 정보는 국외로 나갈 수 있으며, 나라는 정해져 있지 않습니다. Google은
        부정 사용을 찾고 막기 위해 이 정보를 55일 동안 보관합니다. 제품 개선에는 사용하지
        않지만, 정책 위반을 가려내는 모델의 학습에는 사용할 수 있습니다.
      </p>
      <p>
        동의하지 않으면 영수증·식재료 사진 업로드와 사진 분석을 사용할 수 없습니다. 직접 입력,
        냉장고 관리, 레시피 추천은 사용할 수 있습니다. 나중에 마이페이지에서 동의할 수 있습니다.
      </p>
      <PrivacyPolicyLink className="self-start" />
    </div>
  );
}
