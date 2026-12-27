import { PushSubscriptionCheck } from "@/components/push-subscription-check";
import { ShoppingAddedNotice } from "@/components/shopping-added-notice";
import { TabBar } from "@/components/tab-bar";

// 탭 바가 있는 화면의 틀. (tabs) 폴더 이름은 주소에 들어가지 않는다.
// 탭 바에 가려지지 않게 비우는 아래 공간은 TabBar가 같이 만든다.
export default function TabsLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <main className="flex flex-1 flex-col">{children}</main>
      <TabBar />
      <ShoppingAddedNotice />
      <PushSubscriptionCheck />
    </>
  );
}
