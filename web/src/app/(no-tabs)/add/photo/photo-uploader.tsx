"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Camera, Image as ImageIcon, ReceiptText, ShoppingBasket, Smartphone, type LucideIcon } from "lucide-react";
import { FlowScreen } from "@/components/flow-screen";
import { Button, buttonVariants } from "@/components/ui/button";
import { compressImage, ImageDecodeError, ImageTooLongError } from "@/lib/image-compress";
import { isMockScenario, type MockScenario } from "@/lib/mock-scenario";
import { consentPath } from "@/lib/image-consent";
import { ConsentRequiredError, NotLoggedInError, uploadRecognitionPhoto } from "@/lib/photo-upload";
import { requestAnalyze } from "@/lib/recognition-analyze";
import { analyzeFlowId, ensureFlow, linkRecognition } from "@/lib/registration-flow";
import { isSourceType, SOURCE_TYPE_LABELS, UNKNOWN_SOURCE_LABEL, type SourceType } from "@/lib/source-type";
import { cn } from "@/lib/utils";
import { AnalyzeFailedView, type AnalyzeFailReason } from "./analyze-failed-view";
import { AnalyzingView } from "./analyzing-view";

// 사진 올리기 단계의 실패 (ADD-3)
type UploadFailReason = "decode" | "too_long" | "upload" | "login";

// 줄인 사진과 미리보기용 blob 주소
type Shot = { blob: Blob; url: string };

type State =
  | { step: "idle" }
  | { step: "compressing" }
  | { step: "uploading"; shot: Shot }
  | { step: "failed"; reason: UploadFailReason; shot?: Shot }
  // finished: 결과가 와서 확인 화면으로 넘어가는 중
  | { step: "analyzing"; shot: Shot; path: string; finished?: boolean }
  | { step: "analyzeFailed"; reason: AnalyzeFailReason; shot: Shot; path: string };

const UPLOAD_FAIL_MESSAGES: Record<UploadFailReason, string> = {
  decode: "사진을 읽지 못함",
  // 버튼은 앨범 하나뿐이라, 다시 골라도 같은 까닭으로 막히지 않게 무엇을 할지도 적는다
  too_long: "너무 긴 캡처 · 화면을 나눠서 캡처",
  upload: "올리지 못함",
  login: "로그인 필요",
};

// 사진 자리의 찍는 요령 (시안 07). 휴대폰 카메라가 따로 열려서, 실제로 찍을 때는 점선 틀이 보이지 않는다.
// 그래서 시안의 "영수증을 네모 안에 맞추기" 대신 전체가 보이게 찍으라고 쓴다 (디자인 담당 결정 2026-12-26).
// 주문내역 캡처는 보관하는 사진에 개인정보가 그대로 남아서, 잘라 낼 것을 올리기 전에 알린다 (#250)
const TIPS: Record<SourceType, { icon: LucideIcon; main: string; sub: string }> = {
  receipt: { icon: ReceiptText, main: "영수증 전체가 보이게 찍기", sub: "구겨진 곳은 펴서 · 밝은 곳에서" },
  order_capture: { icon: Smartphone, main: "주문 한 건씩 캡처하기", sub: "이름·전화번호·주소·공동현관 비밀번호는 잘라 내기" },
  photo: { icon: ShoppingBasket, main: "재료가 모두 보이게 찍기", sub: "겹치지 않게 놓고 · 밝은 곳에서" },
};

// 사진 찍기와 올리기 (ADD-3, 시안 07), 분석 중(analyzing-view.tsx)과 인식 실패(analyze-failed-view.tsx) (ADD-7).
// 찍거나 고르면 바로 줄여서 사진 보관함에 올리고, 이어서 분석을 요청한다.
// 분석이 끝나면 확인 화면(ADD-5)으로 가고, 실패하면 이 화면에서 [다시 찍기] [직접 입력]을 준다.
// 종류(영수증·식재료 사진·주문내역 캡처)는 주소의 source_type으로 받는다. 종류마다 줄이는 크기가 다르다.
export function PhotoUploader() {
  const searchParams = useSearchParams();
  const sourceType = searchParams.get("source_type");
  // 실패 화면 시험용 (Issue #47). 주소에 mock_scenario=empty 등을 붙이면 분석 요청에 넘긴다.
  // 베타(Production)에서는 분석 요청 서버가 무시한다 (결정 로그 L1-9 ④)
  const mockParam = searchParams.get("mock_scenario");
  const mockScenario = isMockScenario(mockParam) ? mockParam : undefined;

  // 주소를 손으로 고쳐서 모르는 종류가 오면 등록 방식 선택으로 돌려보낸다
  if (!isSourceType(sourceType)) {
    return (
      <FlowScreen title={UNKNOWN_SOURCE_LABEL} fallback="/add">
        <div className="flex items-center justify-between gap-3 px-5 py-2">
          <p role="alert">잘못된 주소</p>
          <Link href="/add" className={cn(buttonVariants({ variant: "sub", size: "cta" }), "h-11 shrink-0")}>
            등록 방식 선택
          </Link>
        </div>
      </FlowScreen>
    );
  }

  // 주소의 물음표 뒤만 바뀌면 화면이 그대로 남아서 지난 종류의 실패 화면이 이어진다.
  // 종류나 시험 값이 바뀌면 처음 상태로 새로 그린다
  return (
    <Uploader
      key={`${sourceType}:${mockScenario ?? ""}`}
      sourceType={sourceType}
      mockScenario={mockScenario}
    />
  );
}

function Uploader({
  sourceType,
  mockScenario,
}: {
  sourceType: SourceType;
  mockScenario?: MockScenario;
}) {
  const router = useRouter();
  const [state, setState] = useState<State>({ step: "idle" });
  const cameraRef = useRef<HTMLInputElement>(null);
  const albumRef = useRef<HTMLInputElement>(null);
  // 화면을 떠날 때마다 1씩 늘린다. 떠나기 전에 시작한 올리기·분석의 결과는 버린다
  const visitRef = useRef(0);
  // 분석 요청이 이미 나가 있으면 다시 보내지 않는다
  const analyzingRef = useRef(false);

  // 사진 보관에 동의하지 않았다고 서버(보관함 규칙, 분석 API)가 거절했을 때 (PRIV-2).
  // 사진 화면에 들어올 때도 확인하지만(page.tsx), 다른 기기나 탭에서 상태가 바뀌었을 수 있다.
  // 동의하면 같은 종류의 사진 화면으로 돌아온다. replace라서 동의 화면에서 뒤로 가면 등록 방식 선택으로 간다
  function goToConsent() {
    router.replace(consentPath(`/add/photo?source_type=${sourceType}`));
  }
  const preview = "shot" in state ? state.shot?.url : undefined;

  // 미리보기 주소가 바뀌거나 화면을 떠나면 주소를 풀어 메모리를 돌려준다
  useEffect(() => {
    if (!preview) return;
    return () => URL.revokeObjectURL(preview);
  }, [preview]);

  // 다른 화면으로 가도 Next.js가 이 화면을 숨겨 두고 상태를 남긴다 (Cache Components의 Activity).
  // 다시 들어왔을 때 지난 사진, "분석 중", 실패 화면이 남아 있지 않게 떠날 때 처음 상태로 돌린다.
  // 분석 중에 뒤로 가면 결과가 와도 확인 화면으로 끌고 가지 않는다
  useLayoutEffect(() => {
    return () => {
      visitRef.current += 1;
      analyzingRef.current = false;
      setState({ step: "idle" });
    };
  }, []);

  async function analyze(shot: Shot, path: string) {
    if (analyzingRef.current) return;
    analyzingRef.current = true;
    const visit = visitRef.current;
    setState({ step: "analyzing", shot, path });

    const requestedAt = performance.now();
    const result = await requestAnalyze(path, sourceType, mockScenario, analyzeFlowId(sourceType));
    if (visit !== visitRef.current) return;
    const waitMs = performance.now() - requestedAt;

    // 분석 중 화면을 그대로 둔 채 넘어간다. replace라서 확인 화면에서 뒤로 가면 등록 방식 선택으로 간다
    function goToReview(recognitionId: number) {
      linkRecognition(sourceType, recognitionId, waitMs);
      setState({ step: "analyzing", shot, path, finished: true });
      router.replace(`/add/review/${recognitionId}`);
    }
    if (result.ok) {
      goToReview(result.recognition_id);
      return;
    }
    // AI 원본은 인식 기록에 저장됐는데 그 뒤(사전 읽기)에서 실패하면 기록 번호가 같이 온다.
    // 이때는 분석을 다시 요청하지 않고 확인 화면으로 간다. 다시 요청하면 같은 사진의 기록이 하나 더 생기고 AI 비용도 다시 든다.
    // 확인 화면은 인식 기록을 다시 읽고, 거기서도 사전을 못 읽으면 자기 [다시 시도]를 준다.
    // no_food도 기록 번호가 오지만 확인할 품목이 없으니 아래 실패 화면으로 보낸다
    if (result.reason === "error" && result.recognition_id !== undefined) {
      goToReview(result.recognition_id);
      return;
    }
    analyzingRef.current = false;
    if (result.reason === "not_logged_in") {
      setState({ step: "failed", reason: "login", shot });
      return;
    }
    if (result.reason === "consent_required") {
      goToConsent();
      return;
    }
    setState({ step: "analyzeFailed", reason: result.reason, shot, path });
  }

  async function upload(shot: Shot) {
    const visit = visitRef.current;
    setState({ step: "uploading", shot });
    let path: string;
    try {
      path = await uploadRecognitionPhoto(shot.blob);
    } catch (error) {
      if (visit !== visitRef.current) return;
      if (error instanceof NotLoggedInError) {
        setState({ step: "failed", reason: "login", shot });
        return;
      }
      if (error instanceof ConsentRequiredError) {
        goToConsent();
        return;
      }
      console.error("사진 올리기 실패", error);
      setState({ step: "failed", reason: "upload", shot });
      return;
    }
    if (visit !== visitRef.current) return;
    await analyze(shot, path);
  }

  async function handleFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // 같은 사진을 다시 골라도 change가 일어나게 비운다
    event.target.value = "";
    if (!file) return;

    ensureFlow(sourceType);
    const visit = visitRef.current;
    setState({ step: "compressing" });
    let compressed: Blob;
    try {
      compressed = await compressImage(file, sourceType);
    } catch (error) {
      if (visit !== visitRef.current) return;
      if (error instanceof ImageTooLongError) {
        setState({ step: "failed", reason: "too_long" });
        return;
      }
      if (!(error instanceof ImageDecodeError)) console.error("사진 줄이기 실패", error);
      setState({ step: "failed", reason: "decode" });
      return;
    }
    if (visit !== visitRef.current) return;
    await upload({ blob: compressed, url: URL.createObjectURL(compressed) });
  }

  return (
    <>
      {view()}
      {sourceType !== "order_capture" && (
        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleFile}
          className="hidden"
          tabIndex={-1}
          aria-hidden
        />
      )}
      <input
        ref={albumRef}
        type="file"
        accept="image/*"
        onChange={handleFile}
        className="hidden"
        tabIndex={-1}
        aria-hidden
      />
    </>
  );

  function view() {
    switch (state.step) {
      case "compressing":
      case "uploading":
        return <AnalyzingView sourceType={sourceType} photo={preview} phase="upload" />;
      case "analyzing":
        return <AnalyzingView sourceType={sourceType} photo={preview} phase={state.finished ? "done" : "analyze"} />;
      case "analyzeFailed":
        return (
          <AnalyzeFailedView
            sourceType={sourceType}
            reason={state.reason}
            onRetry={() => analyze(state.shot, state.path)}
            onRetake={() => setState({ step: "idle" })}
          />
        );
      default:
        return (
          <FinderView
            sourceType={sourceType}
            photo={preview}
            failed={state.step === "failed" ? state : null}
            onRetryUpload={upload}
            onAlbum={() => albumRef.current?.click()}
            onCamera={() => cameraRef.current?.click()}
          />
        );
    }
  }
}

// 사진 고르기 화면 (시안 07): 어두운 사진 자리, 아래에 [앨범] [촬영]. 주문내역 캡처는 찍을 것이 없어 [앨범]만 둔다.
// 사진을 읽지 못했거나 올리지 못했을 때도 이 화면이고, 버튼 위에 까닭과 다음 행동을 보여 준다 (DESIGN.md 2장)
function FinderView({
  sourceType,
  photo,
  failed,
  onRetryUpload,
  onAlbum,
  onCamera,
}: {
  sourceType: SourceType;
  /** 올리지 못한 사진. 없으면 점선 틀과 찍는 요령을 보여 준다 */
  photo?: string;
  failed: Extract<State, { step: "failed" }> | null;
  onRetryUpload: (shot: Shot) => void;
  onAlbum: () => void;
  onCamera: () => void;
}) {
  const { icon: Icon, main, sub } = TIPS[sourceType];
  const smallButton = cn(buttonVariants({ variant: "sub", size: "cta" }), "h-11 shrink-0");
  const failedShot = failed?.shot;
  const albumOnly = sourceType === "order_capture";

  return (
    <FlowScreen title={SOURCE_TYPE_LABELS[sourceType]} fallback="/add">
      <div className="flex flex-1 flex-col gap-5 px-4 pt-2 pb-7">
        <div className="relative flex min-h-60 flex-1 flex-col items-center justify-center gap-3 rounded-sm bg-finder p-5 text-center text-finder-ink">
          {photo ? (
            // 화면에서 방금 만든 blob 주소라 next/image를 쓰지 않는다
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photo} alt="" className="absolute inset-0 size-full object-contain p-5" />
          ) : (
            <>
              <div className="flex max-h-100 min-h-0 w-57.5 max-w-full flex-1 items-center justify-center rounded-sm border-2 border-dashed border-finder-ink/55">
                <Icon aria-hidden className="size-10 text-finder-ink/60" strokeWidth={1.6} />
              </div>
              <p className="text-sm font-semibold">{main}</p>
              <p className="text-xs text-finder-ink/70">{sub}</p>
            </>
          )}
        </div>

        {failed && (
          <div className="flex min-h-11 items-center justify-between gap-3 px-1">
            <p role="alert" className="text-warn">
              {UPLOAD_FAIL_MESSAGES[failed.reason]}
            </p>
            {/* 사진을 읽지 못하면 아래 버튼으로 다시 고른다 */}
            {failed.reason === "upload" && failedShot && (
              <button type="button" onClick={() => onRetryUpload(failedShot)} className={smallButton}>
                다시 시도
              </button>
            )}
            {failed.reason === "login" && (
              <Link
                href={`/login?next=${encodeURIComponent(`/add/photo?source_type=${sourceType}`)}`}
                className={smallButton}
              >
                로그인
              </Link>
            )}
          </div>
        )}

        <div className={cn("grid gap-2", !albumOnly && "grid-cols-2")}>
          <Button type="button" variant={albumOnly ? "main" : "sub"} size="cta" onClick={onAlbum}>
            <ImageIcon aria-hidden className="size-5" />
            앨범
          </Button>
          {!albumOnly && (
            <Button type="button" variant="main" size="cta" onClick={onCamera}>
              <Camera aria-hidden className="size-5" />
              촬영
            </Button>
          )}
        </div>
      </div>
    </FlowScreen>
  );
}
