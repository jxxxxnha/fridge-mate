import { BackButton } from "@/components/back-button";
import { PRIVACY_CONTACT, PRIVACY_POLICY, type PolicyBlock } from "@/lib/privacy-policy";

// 개인정보 처리방침 화면 (PRIV-3). 로그인 화면, 사진 보관 동의 문구(동의 화면·온보딩 첫 단계), 마이페이지가 연다.
// 가입 전에 무엇을 모으는지 읽을 수 있어야 해서 로그인과 초대 코드 없이 열린다
// (proxy.ts의 PUBLIC_PATHS, lib/beta-invite.ts의 OPEN_TO_UNINVITED).
// 문구는 lib/privacy-policy.ts에 있다. 문서의 표는 항목 이름 아래에 설명을 두는 목록으로 보여 준다.
// 돌아갈 화면이 없으면(주소를 직접 침) 첫 화면(/)으로 간다. 로그인하지 않았으면 proxy가 거기서 로그인 화면으로 보낸다.
export default function PrivacyPage() {
  const contactEmail = PRIVACY_CONTACT.email;

  return (
    <div className="flex flex-1 flex-col">
      <header className="flex h-14 items-center gap-1 px-2">
        <BackButton />
        <h1 className="text-lg font-semibold">개인정보 처리방침</h1>
      </header>

      {/* 글이 길어서 한글 단어 중간에서 줄이 바뀌지 않게 띄어쓰기에서 바꾼다. 아주 긴 낱말은 넘치지 않게 끊는다 (레시피 카드와 같다) */}
      <div className="flex flex-col gap-10 break-words break-keep px-4 pb-8 pt-2 text-base leading-relaxed">
        {PRIVACY_POLICY.map((section) => (
          <section key={section.title} className="flex flex-col gap-4">
            <h2 className="text-lg font-semibold">{section.title}</h2>
            {section.blocks.map((block, index) => (
              <Block key={index} block={block} />
            ))}
          </section>
        ))}

        {/* 문의 이메일이 아직 없으면 칸째 뺀다. 자리 표시 글자를 사용자에게 보여 주지 않는다 */}
        {contactEmail && (
          <section className="flex flex-col gap-4">
            <h2 className="text-lg font-semibold">{PRIVACY_CONTACT.title}</h2>
            <p>
              {PRIVACY_CONTACT.label}:{" "}
              <a href={`mailto:${contactEmail}`} className="break-all underline underline-offset-4">
                {contactEmail}
              </a>
            </p>
          </section>
        )}
      </div>
    </div>
  );
}

function Block({ block }: { block: PolicyBlock }) {
  if (block.kind === "text") return <p>{block.text}</p>;
  return (
    <dl className="flex flex-col gap-4">
      {block.items.map((item) => (
        <div key={item.term} className="flex flex-col gap-0.5">
          <dt className="font-medium">{item.term}</dt>
          <dd>{item.detail}</dd>
        </div>
      ))}
    </dl>
  );
}
