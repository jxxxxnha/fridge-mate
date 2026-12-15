import { Button } from "@/components/ui/button";
import { signOut } from "./actions";

// 마이페이지 내용은 Layer 2에서 만든다.
// 지금은 로그인 확인용 임시 로그아웃 버튼만 둔다 (AUTH-1).
// 로그인하지 않은 사용자는 proxy가 로그인 화면으로 보내서 이 화면에 오지 않는다 (AUTH-2).
export default function MyPage() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
      <h1 className="text-xl font-semibold">마이페이지</h1>
      <form action={signOut}>
        <Button type="submit" variant="outline" className="h-11 px-4 text-base">
          로그아웃
        </Button>
      </form>
    </div>
  );
}
