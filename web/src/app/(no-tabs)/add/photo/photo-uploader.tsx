"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Camera, Images, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { compressImage, ImageDecodeError } from "@/lib/image-compress";
import { NotLoggedInError, uploadRecognitionPhoto } from "@/lib/photo-upload";
import { isSourceType, type SourceType } from "@/lib/source-type";

type FailReason = "decode" | "upload" | "login";

// 줄인 사진과 미리보기용 blob 주소
type Shot = { blob: Blob; url: string };

type State =
  | { step: "idle" }
  | { step: "compressing" }
  | { step: "uploading"; shot: Shot }
  | { step: "failed"; reason: FailReason; shot?: Shot }
  | { step: "done"; shot: Shot; path: string };

const FAIL_MESSAGES: Record<FailReason, string> = {
  decode: "사진을 읽지 못함",
  upload: "올리지 못함",
  login: "로그인 필요",
};

// 사진 찍기와 올리기 (ADD-3). 찍거나 고르면 바로 줄여서 사진 보관함에 올린다.
// 종류(영수증·식재료 사진)는 주소의 source_type으로 받는다. 종류마다 줄이는 크기가 다르다.
export function PhotoUploader() {
  const sourceType = useSearchParams().get("source_type");

  // 주소를 손으로 고쳐서 모르는 종류가 오면 등록 방식 선택으로 돌려보낸다
  if (!isSourceType(sourceType)) {
    return (
      <div className="flex items-center justify-between gap-3 px-4">
        <p role="alert">잘못된 주소</p>
        <Link
          href="/add"
          className="flex h-11 shrink-0 items-center rounded-lg border border-border px-4 text-base active:bg-muted"
        >
          등록 방식 선택
        </Link>
      </div>
    );
  }

  return <Uploader sourceType={sourceType} />;
}

function Uploader({ sourceType }: { sourceType: SourceType }) {
  const [state, setState] = useState<State>({ step: "idle" });
  const cameraRef = useRef<HTMLInputElement>(null);
  const albumRef = useRef<HTMLInputElement>(null);

  const busy = state.step === "compressing" || state.step === "uploading";
  const preview = "shot" in state ? state.shot?.url : undefined;

  // 미리보기 주소가 바뀌거나 화면을 떠나면 주소를 풀어 메모리를 돌려준다
  useEffect(() => {
    if (!preview) return;
    return () => URL.revokeObjectURL(preview);
  }, [preview]);

  async function upload(shot: Shot) {
    setState({ step: "uploading", shot });
    try {
      const path = await uploadRecognitionPhoto(shot.blob);
      // TODO(ADD-4 #44): 여기서 path와 sourceType을 분석 요청(POST /api/recognitions/analyze)으로 넘긴다
      setState({ step: "done", shot, path });
    } catch (error) {
      if (error instanceof NotLoggedInError) {
        setState({ step: "failed", reason: "login", shot });
        return;
      }
      console.error("사진 올리기 실패", error);
      setState({ step: "failed", reason: "upload", shot });
    }
  }

  async function handleFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // 같은 사진을 다시 골라도 change가 일어나게 비운다
    event.target.value = "";
    if (!file) return;

    setState({ step: "compressing" });
    let compressed: Blob;
    try {
      compressed = await compressImage(file, sourceType);
    } catch (error) {
      if (!(error instanceof ImageDecodeError)) console.error("사진 줄이기 실패", error);
      setState({ step: "failed", reason: "decode" });
      return;
    }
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
        {state.step === "done" && <p role="status">올림</p>}
        {state.step === "failed" && (
          <>
            <p role="alert" className="text-destructive">
              {FAIL_MESSAGES[state.reason]}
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
              <Link
                href={loginHref}
                className="flex h-11 shrink-0 items-center rounded-lg border border-border px-4 text-base active:bg-muted"
              >
                로그인
              </Link>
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
