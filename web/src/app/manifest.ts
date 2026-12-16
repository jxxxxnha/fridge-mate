import type { MetadataRoute } from "next";
import {
  APP_COLOR,
  APP_DESCRIPTION,
  APP_NAME,
  APP_SHORT_NAME,
} from "@/lib/app-info";

// 홈 화면에 추가했을 때 쓰는 앱 정보 (NOTI-2). /manifest.webmanifest 주소로 나간다.
// 아이폰이 쓰는 이름과 아이콘은 layout.tsx에 있다.
export default function manifest(): MetadataRoute.Manifest {
  return {
    // 휴대폰이 같은 앱인지 알아보는 이름표. 바꾸면 이미 설치한 사람에게 다른 앱이 되니 그대로 둔다.
    id: "/",
    name: APP_NAME,
    short_name: APP_SHORT_NAME,
    description: APP_DESCRIPTION,
    lang: "ko",
    // 첫 화면은 app/page.tsx가 정한다. 첫 화면이 바뀌어도 여기는 고치지 않는다.
    start_url: "/",
    // 주소창 없이 연다.
    display: "standalone",
    background_color: APP_COLOR,
    theme_color: APP_COLOR,
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      // 안드로이드가 동그라미 같은 모양으로 잘라 쓰는 그림. 중요한 것은 가운데 80% 안에 둔다.
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
