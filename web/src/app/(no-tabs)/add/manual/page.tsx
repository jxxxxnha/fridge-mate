import { BackButton } from "@/components/back-button";

// 직접 입력 화면. 내용은 ADD-2에서 채운다.
export default function AddManualPage() {
  return (
    <div className="flex flex-col">
      <header className="flex h-14 items-center gap-1 px-2">
        <BackButton fallback="/add" />
        <h1 className="text-lg font-semibold">직접 입력</h1>
      </header>
      <p className="p-6 text-center text-muted-foreground">준비 중이에요</p>
    </div>
  );
}
