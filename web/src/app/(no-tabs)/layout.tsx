// 탭 바가 없는 화면의 틀: 등록 흐름, 나중에 로그인·온보딩.
// (no-tabs) 폴더 이름은 주소에 들어가지 않는다.
export default function NoTabsLayout({ children }: LayoutProps<"/">) {
  return (
    <main className="flex flex-1 flex-col pb-[env(safe-area-inset-bottom)]">
      {children}
    </main>
  );
}
