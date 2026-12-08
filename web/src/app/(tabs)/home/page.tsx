// 홈 대시보드는 Layer 2에서 만든다.
export default function HomePage() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6">
      <h1 className="text-xl font-semibold">홈</h1>
      <p className="text-muted-foreground">준비 중이에요</p>
    </div>
  );
}
