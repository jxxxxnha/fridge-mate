import type { Metadata, Viewport } from "next";
import { Geist_Mono } from "next/font/google";
import localFont from "next/font/local";
import { Suspense } from "react";
import { AppOpenedLog } from "@/components/app-opened-log";
import { FirstHomeTracker } from "@/components/first-home-tracker";
import { HistoryTracker } from "@/components/history-tracker";
import { ServiceWorkerRegister } from "@/components/service-worker-register";
import {
  APP_COLOR,
  APP_DESCRIPTION,
  APP_NAME,
  APP_SHORT_NAME,
} from "@/lib/app-info";
import "./globals.css";

// 앱 전체 글꼴 (DESIGN-1). 굵기 300~900이 한 파일에 들어 있다. 받은 ttf(1.9MB)를 휴대폰에서 빨리 받게 woff2로 바꾼 것이다.
// SIL Open Font License 1.1이라 앱에 넣어 쓸 수 있다
const suite = localFont({
  src: "./fonts/SUITE-Variable.woff2",
  weight: "300 900",
  variable: "--font-suite",
  fallback: ["system-ui", "sans-serif"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: APP_NAME,
  description: APP_DESCRIPTION,
  // 아이폰에서 홈 화면에 추가할 때 쓰는 이름과 아이콘. 안드로이드가 쓰는 정보는 manifest.ts에 있다.
  // 그림을 app/apple-icon.png로 두면 안 된다. web/public 밖의 png는 .gitignore가 막아서 올라가지 않는다.
  appleWebApp: { title: APP_SHORT_NAME },
  icons: { apple: { url: "/icons/apple-icon.png", sizes: "180x180" } },
};

// 아이폰 노치·홈 바 영역까지 화면을 채우고, 가려질 부분은 safe-area 여백으로 비운다.
export const viewport: Viewport = {
  viewportFit: "cover",
  themeColor: APP_COLOR,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="ko"
      className={`${suite.variable} ${geistMono.variable} h-full antialiased`}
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
        {/* 홈을 떠났는지 본다. 앱을 열고 처음 보는 홈에서만 탭 바를 숨긴다 (DESIGN-4). 주소를 읽어서 Suspense로 감싼다 */}
        <Suspense fallback={null}>
          <FirstHomeTracker />
        </Suspense>
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
