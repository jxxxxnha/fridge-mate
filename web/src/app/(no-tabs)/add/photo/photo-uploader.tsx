"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Camera, Images, LoaderCircle } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { compressImage, ImageDecodeError } from "@/lib/image-compress";
import { isMockScenario, type MockScenario } from "@/lib/mock-scenario";
import { consentPath } from "@/lib/image-consent";
import { ConsentRequiredError, NotLoggedInError, uploadRecognitionPhoto } from "@/lib/photo-upload";
import { requestAnalyze } from "@/lib/recognition-analyze";
import { analyzeFlowId, ensureFlow, linkRecognition } from "@/lib/registration-flow";
import type { AnalyzeFailureReason } from "@/lib/recognition-transform";
import { isSourceType, type SourceType } from "@/lib/source-type";
import { StartRegistrationLink } from "../start-registration-link";

// 사진 올리기 단계의 실패 (ADD-3)
type UploadFailReason = "decode" | "upload" | "login";

// 분석 단계의 실패 (ADD-7). 로그인 만료는 올리기 단계와 같이 "login"으로 보내고,
// 사진 보관 동의가 없으면(PRIV-2) 실패 화면 대신 동의 화면으로 보낸다
type AnalyzeFailReason = Exclude<AnalyzeFailureReason, "not_logged_in" | "consent_required">;

// 줄인 사진과 미리보기용 blob 주소
type Shot = { blob: Blob; url: string };

type State =
  | { step: "idle" }
  | { step: "compressing" }
  | { step: "uploading"; shot: Shot }
  | { step: "failed"; reason: UploadFailReason; shot?: Shot }
  | { step: "analyzing"; shot: Shot; path: string }
  | { step: "analyzeFailed"; reason: AnalyzeFailReason; shot: Shot; path: string };

const UPLOAD_FAIL_MESSAGES: Record<UploadFailReason, string> = {
  decode: "사진을 읽지 못함",
  upload: "올리지 못함",
  login: "로그인 필요",
};

// AI 서버 응답 없음·시간 초과·오류는 같은 문구로 보여 주고 [다시 시도]를 준다.
// bad_request·forbidden은 화면 코드가 잘못 불렀을 때라 다시 해도 같아서 [다시 시도]를 주지 않는다
const ANALYZE_FAIL_MESSAGES: Record<AnalyzeFailReason, string> = {
  unreachable: "인식 실패",
  error: "인식 실패",
  bad_request: "인식 실패",
  forbidden: "인식 실패",
  no_food: "재료를 찾지 못함",
  daily_limit: "오늘 인식 횟수 초과",
};

const RETRYABLE: ReadonlySet<AnalyzeFailReason> = new Set(["unreachable", "error"]);

const linkButton =
  "flex shrink-0 items-center justify-center rounded-lg border border-border text-base active:bg-muted";

// 사진 찍기와 올리기 (ADD-3), 분석 중과 인식 실패 (ADD-7).
// 찍거나 고르면 바로 줄여서 사진 보관함에 올리고, 이어서 분석을 요청한다.
// 분석이 끝나면 확인 화면(ADD-5)으로 가고, 실패하면 이 화면에서 [다시 찍기] [직접 입력]을 준다.
// 종류(영수증·식재료 사진)는 주소의 source_type으로 받는다. 종류마다 줄이는 크기가 다르다.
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
      <div className="flex items-center justify-between gap-3 px-4">
        <p role="alert">잘못된 주소</p>
        <Link href="/add" className={`${linkButton} h-11 px-4`}>
          등록 방식 선택
        </Link>
      </div>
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

  const busy =
    state.step === "compressing" || state.step === "uploading" || state.step === "analyzing";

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

    // 분석 중 상태를 그대로 둔 채 넘어간다. replace라서 확인 화면에서 뒤로 가면 등록 방식 선택으로 간다
    if (result.ok) {
      linkRecognition(sourceType, result.recognition_id, waitMs);
      router.replace(`/add/review/${result.recognition_id}`);
      return;
    }
    // AI 원본은 인식 기록에 저장됐는데 그 뒤(사전 읽기)에서 실패하면 기록 번호가 같이 온다.
    // 이때는 분석을 다시 요청하지 않고 확인 화면으로 간다. 다시 요청하면 같은 사진의 기록이 하나 더 생기고 AI 비용도 다시 든다.
    // 확인 화면은 인식 기록을 다시 읽고, 거기서도 사전을 못 읽으면 자기 [다시 시도]를 준다.
    // no_food도 기록 번호가 오지만 확인할 품목이 없으니 아래 실패 화면으로 보낸다
    if (result.reason === "error" && result.recognition_id !== undefined) {
      linkRecognition(sourceType, result.recognition_id, waitMs);
      router.replace(`/add/review/${result.recognition_id}`);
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
      if (!(error instanceof ImageDecodeError)) console.error("사진 줄이기 실패", error);
      setState({ step: "failed", reason: "decode" });
      return;
    }
    if (visit !== visitRef.current) return;
    await upload({ blob: compressed, url: URL.createObjectURL(compressed) });
  }

  const loginHref = `/login?next=${encodeURIComponent(`/add/photo?source_type=${sourceType}`)}`;

  return (
    <div className="flex flex-1 flex-col gap-4 px-4 pb-4">
      <div className="relative flex min-h-0 flex-1 items-center justify-center">
        {preview && (
          // 화면에서 방금 만든 blob 주소라 next/image를 쓰지 않는다
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={preview}
            alt=""
            className="absolute inset-0 size-full rounded-lg object-contain"
          />
        )}
      </div>

      <div className="flex min-h-11 items-center justify-between gap-3" aria-live="polite">
        {state.step === "compressing" && <Pending label="줄이는 중" />}
        {state.step === "uploading" && <Pending label="올리는 중" />}
        {state.step === "analyzing" && <Pending label="분석 중" />}
        {state.step === "failed" && (
          <>
            <p role="alert" className="text-destructive">
              {UPLOAD_FAIL_MESSAGES[state.reason]}
            </p>
            {/* 오류는 원인 + 다음 행동 (DESIGN.md 2장). 사진을 읽지 못하면 아래 버튼으로 다시 고른다 */}
            {state.reason === "upload" && state.shot && (
              <Button
                type="button"
                variant="outline"
                onClick={() => upload(state.shot!)}
                className="h-11 shrink-0 px-4 text-base"
              >
                다시 시도
              </Button>
            )}
            {state.reason === "login" && (
              <Link href={loginHref} className={`${linkButton} h-11 px-4`}>
                로그인
              </Link>
            )}
          </>
        )}
        {state.step === "analyzeFailed" && (
          <>
            <div role="alert" className="flex flex-col gap-1">
              <p className="text-destructive">{ANALYZE_FAIL_MESSAGES[state.reason]}</p>
              {/* 영수증은 구겨지거나 어두우면 글자를 못 읽는 일이 많아서 찍는 요령 한 줄을 둔다 */}
              {state.reason === "no_food" && sourceType === "receipt" && (
                <p className="text-muted-foreground">밝은 곳에서 영수증 전체가 보이게 찍기</p>
              )}
              {/* 언제 다시 되는지가 없으면 [다시 찍기]를 찾게 된다. 횟수는 한국 날짜 자정에 다시 센다 (AI-13) */}
              {state.reason === "daily_limit" && (
                <p className="text-muted-foreground">내일 다시 가능</p>
              )}
            </div>
            {/* 잠깐의 장애면 같은 사진으로 다시 분석한다. 사진은 이미 올라가 있어서 다시 올리지 않는다 */}
            {RETRYABLE.has(state.reason) && (
              <Button
                type="button"
                variant="outline"
                onClick={() => analyze(state.shot, state.path)}
                className="h-11 shrink-0 px-4 text-base"
              >
                다시 시도
              </Button>
            )}
          </>
        )}
      </div>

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
      <input
        ref={albumRef}
        type="file"
        accept="image/*"
        onChange={handleFile}
        className="hidden"
        tabIndex={-1}
        aria-hidden
      />

      {state.step === "analyzeFailed" && state.reason === "daily_limit" ? (
        // 오늘 횟수를 다 썼으면 다시 찍어도 같은 거절이 온다. 직접 입력 하나만 주 버튼으로 준다
        <StartRegistrationLink
          source="manual"
          href="/add/manual"
          className={buttonVariants({ className: "h-12 w-full text-base" })}
        >
          직접 입력
        </StartRegistrationLink>
      ) : state.step === "analyzeFailed" ? (
        // 인식이 실패해도 막히지 않고 등록을 끝낼 수 있게 두 길을 준다.
        // 다시 찍기는 같은 종류(주소의 source_type)로 사진 고르기 처음 상태로 돌아간다
        <div className="grid grid-cols-2 gap-2">
          {/* 인식을 그만두고 직접 입력을 새로 고른 것으로 센다 (LOG-3) */}
          <StartRegistrationLink source="manual" href="/add/manual" className={`${linkButton} h-12`}>
            직접 입력
          </StartRegistrationLink>
          <Button
            type="button"
            onClick={() => setState({ step: "idle" })}
            className="h-12 gap-2 text-base"
          >
            <Camera className="size-5" />
            다시 찍기
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => albumRef.current?.click()}
            className="h-12 gap-2 text-base"
          >
            <Images className="size-5" />
            앨범
          </Button>
          <Button
            type="button"
            disabled={busy}
            onClick={() => cameraRef.current?.click()}
            className="h-12 gap-2 text-base"
          >
            <Camera className="size-5" />
            촬영
          </Button>
        </div>
      )}
    </div>
  );
}

function Pending({ label }: { label: string }) {
  return (
    <p role="status" className="flex items-center gap-2 text-muted-foreground">
      <LoaderCircle className="size-5 motion-safe:animate-spin" aria-hidden />
      {label}
    </p>
  );
}
