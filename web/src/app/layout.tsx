import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Suspense } from "react";
import { AppOpenedLog } from "@/components/app-opened-log";
import { HistoryTracker } from "@/components/history-tracker";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "냉장고를 부탁해",
  description: "식재료 등록, 소비기한 관리, 보유 재료 기반 레시피 추천",
};

// 아이폰 노치·홈 바 영역까지 화면을 채우고, 가려질 부분은 safe-area 여백으로 비운다.
export const viewport: Viewport = {
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="ko"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {/* 휴대폰 기준 화면. PC에서는 가운데 최대 480px 폭으로 보인다 */}
        <div className="mx-auto flex w-full max-w-[480px] flex-1 flex-col">
          {children}
        </div>
        {/* 앱을 연 기록 (LOG-3). 주소를 읽어서 아래 HistoryTracker와 같은 이유로 Suspense로 감싼다 */}
        <Suspense fallback={null}>
          <AppOpenedLog />
        </Suspense>
        {/*
          뒤로 가기 버튼이 앱 안에서 돌아갈 화면이 있는지 알 수 있게 이동 기록을 센다.
          주소의 ?값을 읽어서 미리 그릴 수 없으므로 Suspense로 감싼다. 화면에는 아무것도 그리지 않는다.
        */}
        <Suspense fallback={null}>
          <HistoryTracker />
        </Suspense>
      </body>
    </html>
  );
}
