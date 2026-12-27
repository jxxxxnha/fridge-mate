import Image from "next/image";
import { Camera, Image as ImageIcon, Pencil, RotateCw, Smartphone } from "lucide-react";
import { FlowScreen } from "@/components/flow-screen";
import { Button, buttonVariants } from "@/components/ui/button";
import type { AnalyzeFailureReason } from "@/lib/recognition-transform";
import { RETAKE_LABELS, SOURCE_TYPE_LABELS, type SourceType } from "@/lib/source-type";
import { cn } from "@/lib/utils";
import { StartRegistrationLink } from "../start-registration-link";

// 분석 단계의 실패 (ADD-7). 로그인 만료는 올리기 단계와 같이 다루고(photo-uploader.tsx),
// 사진 보관 동의가 없으면(PRIV-2) 실패 화면 대신 동의 화면으로 보낸다
export type AnalyzeFailReason = Exclude<AnalyzeFailureReason, "not_logged_in" | "consent_required">;

// AI 서버 응답 없음·시간 초과·오류는 같은 문구로 보여 주고 [다시 시도]를 준다.
// bad_request·forbidden은 화면 코드가 잘못 불렀을 때라 다시 해도 같아서 [다시 시도]를 주지 않는다
// 확인 화면의 [다시 시도]도 이 문구를 쓴다
export const ANALYZE_FAIL_TITLES: Record<AnalyzeFailReason, string> = {
  unreachable: "인식 실패",
  error: "인식 실패",
  bad_request: "인식 실패",
  forbidden: "인식 실패",
  // 글자는 읽었지만 봉투나 세제만 있는 영수증도 여기로 온다. 그래서 시안의 "영수증을 읽지 못함"을 쓰지 않는다
  no_food: "재료를 찾지 못함",
  daily_limit: "오늘 인식 횟수 초과",
};

export const RETRYABLE: ReadonlySet<AnalyzeFailReason> = new Set(["unreachable", "error"]);

// 재료를 찾지 못했을 때의 찍는 요령과 흔한 까닭. 서버가 까닭을 알려 주지 않아서 늘 같은 세 줄이다 (시안 07-3)
const NO_FOOD: Record<SourceType, { tip: string; reasons: readonly string[] }> = {
  receipt: {
    tip: "밝은 곳에서 영수증 전체가 보이게 찍기",
    reasons: ["글자가 흐리거나 구겨짐", "영수증 끝이 화면 밖으로 잘림", "빛 반사로 글자가 안 보임"],
  },
  order_capture: {
    tip: "상품 이름과 가격이 보이게 캡처하기",
    reasons: ["상품 이름이 화면 밖으로 잘림", "글자가 작거나 흐림", "취소·반품한 상품만 있음"],
  },
  photo: {
    tip: "밝은 곳에서 재료가 모두 보이게 찍기",
    reasons: ["사진이 흐리거나 어두움", "재료가 서로 겹침", "재료가 너무 작게 찍힘"],
  },
};

// 인식 실패 화면 (시안 07-3). 인식이 실패해도 막히지 않고 등록을 끝낼 수 있게 다음 길을 버튼으로 준다.
export function AnalyzeFailedView({
  sourceType,
  reason,
  onRetry,
  onRetake,
}: {
  sourceType: SourceType;
  reason: AnalyzeFailReason;
  /** 같은 사진으로 다시 분석한다. 사진은 이미 올라가 있어서 다시 올리지 않는다 */
  onRetry: () => void;
  /** 같은 종류로 사진 고르기 처음 상태로 돌아간다 */
  onRetake: () => void;
}) {
  const noFood = reason === "no_food" ? NO_FOOD[sourceType] : null;
  // 언제 다시 되는지가 없으면 [다시 찍기]를 찾게 된다. 횟수는 한국 날짜 자정에 다시 센다 (AI-13)
  const sub = noFood?.tip ?? (reason === "daily_limit" ? "내일 다시 가능" : null);

  return (
    // 아래 고정 바가 홈 바 자리를 직접 비운다
    <FlowScreen title={SOURCE_TYPE_LABELS[sourceType]} fallback="/add" className="pb-0">
      {/* 시안(높이 844)에서 그림은 위에서 120px, 까닭 상자는 400px에 있다. 짧은 화면에서는 간격을 줄인다 */}
      <div className="flex flex-1 flex-col items-center px-5 pt-[min(4rem,7.5dvh)] pb-8 text-center">
        <div className="relative">
          {sourceType === "order_capture" ? (
            // 등록 방식 화면과 같다. 그림을 받기 전까지 아이콘을 둔다
            <span className="flex size-33 items-center justify-center text-ink-sub">
              <Smartphone aria-hidden className="size-22 -rotate-8" strokeWidth={1.2} />
            </span>
          ) : (
            <Image
              src={`/register/${sourceType}.webp`}
              alt=""
              width={132}
              height={132}
              unoptimized
              className="size-33 -rotate-8 opacity-85 grayscale-40"
            />
          )}
          <span
            aria-hidden
            className="absolute right-0 bottom-0 flex size-10 items-center justify-center rounded-full bg-warn text-[22px] font-extrabold text-main-foreground"
          >
            {noFood ? "?" : "!"}
          </span>
        </div>
        <div role="alert" className="mt-6.5">
          <h2 className="text-[22px] font-extrabold">{ANALYZE_FAIL_TITLES[reason]}</h2>
          {sub && <p className="mt-1 text-sm text-ink-sub">{sub}</p>}
        </div>
        {noFood && (
          <ul className="mt-[min(4rem,7.5dvh)] flex w-full max-w-79.5 flex-col gap-2 rounded-sm border border-line bg-background px-4.5 py-4 text-left text-sm">
            {noFood.reasons.map((text) => (
              <li key={text} className="flex gap-2.5">
                <span aria-hidden className="text-ink-muted">
                  ·
                </span>
                {text}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="sticky bottom-0 flex flex-col gap-2 border-t border-line-strong bg-background px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)]">
        <Actions sourceType={sourceType} reason={reason} onRetry={onRetry} onRetake={onRetake} />
      </div>
    </FlowScreen>
  );
}

function Actions({
  sourceType,
  reason,
  onRetry,
  onRetake,
}: {
  sourceType: SourceType;
  reason: AnalyzeFailReason;
  onRetry: () => void;
  onRetake: () => void;
}) {
  const RetakeIcon = sourceType === "order_capture" ? ImageIcon : Camera;
  // 인식을 그만두고 직접 입력을 새로 고른 것으로 센다 (LOG-3)
  const manual = (variant: "main" | "sub") => (
    <StartRegistrationLink source="manual" href="/add/manual" className={cn(buttonVariants({ variant, size: "cta" }))}>
      <Pencil aria-hidden className="size-4.5" />
      직접 입력
    </StartRegistrationLink>
  );

  // 오늘 횟수를 다 썼으면 다시 찍어도 같은 거절이 온다. 직접 입력 하나만 준다
  if (reason === "daily_limit") return manual("main");

  // 잠깐의 장애는 같은 사진으로 다시 하면 되는 일이 많다. 그래서 [다시 시도]가 주 버튼이다
  if (RETRYABLE.has(reason)) {
    return (
      <>
        <Button type="button" variant="main" size="cta" onClick={onRetry}>
          <RotateCw aria-hidden className="size-4.5" />
          다시 시도
        </Button>
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="sub" size="cta" onClick={onRetake}>
            <RetakeIcon aria-hidden className="size-4.5" />
            {RETAKE_LABELS[sourceType]}
          </Button>
          {manual("sub")}
        </div>
      </>
    );
  }

  return (
    <>
      <Button type="button" variant="main" size="cta" onClick={onRetake}>
        <RetakeIcon aria-hidden className="size-4.5" />
        {RETAKE_LABELS[sourceType]}
      </Button>
      {manual("sub")}
    </>
  );
}
