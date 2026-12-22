// 브라우저에서 화면이 그려지기 전에 가장 먼저 도는 파일 (Next.js가 이 이름으로 찾는다).
// 늦으면 놓치는 것만 둔다. 여기가 무거우면 첫 화면이 늦어진다.

import { listenForInstallPrompt } from "@/lib/install-prompt";

listenForInstallPrompt();
