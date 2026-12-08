import { redirect } from "next/navigation";

// Layer 1에는 홈 대시보드가 없어서 냉장고가 첫 화면이다.
export default function RootPage() {
  redirect("/fridge");
}
