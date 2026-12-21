import Link from "next/link";
import { cn } from "cn";

// 처리방침 화면(/privacy)으로 가는 작은 글씨 링크 (PRIV-3). 로그인 화면과 사진 보관 동의 문구가 같이 쓴다.
// 마이페이지는 다른 메뉴와 같은 줄 모양이라 이 링크를 쓰지 않는다.
// 글자는 작아도 누르는 곳은 높이 44px로 둔다 (DESIGN.md 5장). 색만으로 링크임을 알리지 않게 밑줄을 긋는다.
export function PrivacyPolicyLink({ className }: { className?: string }) {
  return (
    <Link
      href="/privacy"
      className={cn(
        "flex h-11 items-center text-sm text-muted-foreground underline underline-offset-4 active:text-foreground",
        className,
      )}
    >
      개인정보 처리방침
    </Link>
  );
}
