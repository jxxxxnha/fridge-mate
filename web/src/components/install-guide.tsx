"use client";

import { useState } from "react";
import { STEP_ICONS, StepPicture } from "@/components/install-step-picture";
import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/copy-text";
import { getExternalBrowserUrl, getShareableUrl, USE_CHROME, type InstallStep } from "@/lib/install-guide";

// 홈 화면 추가 안내의 내용 (NOTI-6). 로그인 화면과 냉장고에서 올라오는 창, 마이페이지의 [홈 화면 추가 방법]이 같이 쓴다.

/** 브라우저에서 차례로 누를 버튼 */
export function InstallSteps({ steps }: { steps: InstallStep[] }) {
  return (
    <ol className="flex flex-col gap-3">
      {steps.map((step, index) => (
        <li key={step.name} className="flex items-center gap-3 text-base">
          <StepPicture step={step} />
          <div className="flex min-w-0 gap-2">
            <span className="text-muted-foreground tabular-nums">{index + 1}</span>
            <StepText step={step} />
          </div>
        </li>
      ))}
    </ol>
  );
}

function StepText({ step: { name, icon, iconOnly, where } }: { step: InstallStep }) {
  const Icon = iconOnly && icon ? STEP_ICONS[icon] : null;
  return (
    <p className="min-w-0 break-keep">
      {where && <span className="block">{where}</span>}
      {Icon ? (
        <>
          <Icon aria-hidden className="inline size-5 align-text-bottom" />
          <span className="sr-only">{name}</span>
        </>
      ) : (
        <span className="font-semibold">{name}</span>
      )}{" "}
      누르기
    </p>
  );
}

/** 카카오톡 같은 앱 안에서 열었을 때, 홈 화면에 추가할 수 있는 브라우저로 옮겨 가는 버튼 */
export function OpenInBrowser() {
  // 주소는 누르는 순간에 읽는다. 화면을 그릴 때 읽으면 바로 앞 화면의 주소가 나온다 (Next.js는 화면을 바꾼 뒤에 주소를 바꾼다)
  function open() {
    window.location.href = getExternalBrowserUrl(getShareableUrl());
  }

  return (
    <div className="flex flex-col gap-2">
      <Button type="button" onClick={open} className="h-12 text-base">
        브라우저로 열기
      </Button>
      <CopyAddress variant="outline" />
    </div>
  );
}

/** 삼성 인터넷에서 열었을 때, Chrome으로 옮겨 추가하라는 두 줄. [주소 복사]와 같이 쓴다 */
export function UseChromeNotice() {
  return (
    <div className="flex flex-col gap-1 text-base break-keep">
      <p className="text-foreground">{USE_CHROME.how}</p>
      <p className="text-muted-foreground">{USE_CHROME.why}</p>
    </div>
  );
}

/** 다른 브라우저에 붙여 넣을 주소를 복사하는 버튼. 실패하면 그 아래에 주소를 보여 준다. 세로로 늘어놓는 칸 안에 둔다 */
export function CopyAddress({ variant }: { variant?: "outline" }) {
  const [copied, setCopied] = useState(false);
  /** 복사가 막힌 앱에서, 길게 눌러 직접 복사하게 보여 줄 주소 */
  const [uncopiedUrl, setUncopiedUrl] = useState<string | null>(null);

  // 주소는 OpenInBrowser처럼 누르는 순간에 읽는다
  async function copy(button: HTMLElement) {
    const url = getShareableUrl();
    const done = await copyText(url, button);
    setCopied(done);
    setUncopiedUrl(done ? null : url);
  }

  return (
    <>
      <Button
        type="button"
        variant={variant}
        onClick={(event) => void copy(event.currentTarget)}
        className="h-12 text-base"
      >
        {copied ? "복사됨" : "주소 복사"}
      </Button>
      <span role="status" className="sr-only">
        {copied && "복사됨"}
      </span>
      {uncopiedUrl && (
        <div role="alert" className="flex flex-col gap-1 text-base">
          <p className="text-destructive">복사 실패</p>
          <p className="break-all select-all">{uncopiedUrl}</p>
        </div>
      )}
    </>
  );
}
