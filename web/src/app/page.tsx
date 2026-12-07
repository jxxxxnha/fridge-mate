import { Button } from "@/components/ui/button";

// 임시 첫 화면. UI-1(앱 틀)에서 하단 탭 구조로 바꾼다.
export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-8">
      <h1 className="text-2xl font-semibold">냉장고를 부탁해</h1>
      <p className="text-muted-foreground">Layer 1 개발 중</p>
      <Button>시작하기</Button>
    </main>
  );
}
