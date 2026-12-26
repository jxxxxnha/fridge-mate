import { BackButton } from "@/components/back-button";
import { WithdrawForm } from "./withdraw-form";

// 탈퇴 확인 화면 (MY-4). 마이페이지의 [탈퇴]가 연다.
// 지우는 것과 남는 것은 결정 로그 L2-2, 처리방침(docs/개인정보_문구.md "보관과 삭제")과 같게 둔다. 바꿀 때는 같이 고친다.
// 되돌릴 수 없는 동작이라 DESIGN.md 1장의 "설명을 넣어도 되는 경우"에 든다. 그래도 목록만 두고 문장은 쓰지 않는다.
// 로그인하지 않은 사용자는 proxy가 로그인 화면으로 보낸다 (AUTH-2).

const DELETED = ["계정", "냉장고 재료", "직접 추가한 재료", "재료 설정", "알림 설정", "사진"];
// 사용자 번호와 사진 경로를 비워서 남긴다 (supabase/migrations/20261217150000_withdraw_keep_anonymous_logs.sql)
const KEPT = ["인식 결과", "사용 기록"];

export default function WithdrawPage() {
  return (
    <div className="flex flex-1 flex-col">
      <header className="flex h-14 items-center gap-1 px-2">
        <BackButton fallback="/my" />
        <h1 className="text-lg font-semibold">탈퇴</h1>
      </header>

      <div className="flex flex-1 flex-col gap-8 px-4 pb-8 pt-2">
        <ItemList title="삭제" items={DELETED} />
        <ItemList title="누구 것인지 알 수 없게 남김" items={KEPT} />
      </div>

      <WithdrawForm />
    </div>
  );
}

function ItemList({ title, items }: { title: string; items: string[] }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm text-muted-foreground">{title}</h2>
      <ul className="flex flex-col gap-1 text-base">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  );
}
