import { TabBar } from "@/components/tab-bar";

// 탭 바가 있는 화면의 틀. (tabs) 폴더 이름은 주소에 들어가지 않는다.
export default function TabsLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      {/* 탭 바(4rem)와 아이폰 홈 바 영역만큼 아래를 비워 내용이 가려지지 않게 한다 */}
      <main className="flex flex-1 flex-col pb-[calc(4rem+env(safe-area-inset-bottom))]">
        {children}
      </main>
      <TabBar />
    </>
  );
}
