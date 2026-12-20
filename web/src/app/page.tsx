import { redirect } from "next/navigation";

// 첫 화면은 홈 대시보드다 (HOME-1). 로그인 뒤 기본 화면(DEFAULT_AFTER_LOGIN)과 같다.
export default function RootPage() {
  redirect("/home");
}
