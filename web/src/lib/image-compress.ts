// 사진 줄이기 (ADD-3). 브라우저의 canvas만 쓰고 라이브러리는 쓰지 않는다.
// 화면 코드에서만 부른다 (createImageBitmap, canvas는 브라우저에만 있다).
//
// canvas에 다시 그려서 JPEG로 내보내므로
// - 아이폰 사진(HEIC)도 브라우저가 읽을 수 있으면 JPEG가 된다
// - 위치 정보(GPS) 같은 사진 정보(EXIF)가 빠진다
// - 사진의 회전 정보는 그릴 때 반영해서, 세로로 찍은 사진이 눕지 않는다

import type { SourceType } from "@/lib/source-type"

type CompressSettings = {
  maxSide: number
  quality: number
  /** 줄인 뒤 폭이 이보다 좁아지는 긴 사진은 받지 않는다 */
  minWidth?: number
}

// 종류별 긴 변 최대 길이와 JPEG 품질.
// 베타에서 쓸 값이고 팀 확인 전이다 (결정 로그 L1-8). 바꾸게 되면 여기와 결정 로그를 같이 고치고,
// AI 서버가 줄이는 크기(영수증은 ai-server/app/ocr.py의 MAX_LONG_SIDE)도 같이 본다. 여기만 키우면 AI 서버가 다시 줄여서 인식은 그대로다 (GitHub Issue #100).
// - 영수증: 10장을 비교해 보니 1600px, 2400px, 원본 가운데 뚜렷하게 나은 크기가 없었다 (#132). 올린 뒤에는 되돌릴 수 없어서
//   나중에 다시 비교할 수 있게 큰 쪽으로 둔다
// - 주문내역 캡처: 영수증과 같은 글자 읽기를 거쳐서 같은 값을 쓴다 (#250)
//   긴 스크롤 캡처는 줄이면 글자가 작아져서, 줄인 폭이 minWidth보다 좁아지면 올리기 전에 막는다 (높이가 폭의 4배 초과).
//   600px인 까닭: 쇼핑앱의 작은 글자는 11pt쯤이고 휴대폰 화면 폭은 360~430pt라서, 폭 600px이면 작은 글자가 15~18px이다.
//   지어낸 화면을 그려 AI 서버의 글자 읽기로 재 보니 작은 글자가 10px 아래로 내려가면 못 읽는 줄이 늘었다. 실제 화면은 더 복잡해서 1.5배를 둔다.
//   보통 화면 캡처는 가장 긴 휴대폰도 폭의 2.5배 안쪽이라 걸리지 않는다. 실제 캡처로 다시 재야 한다
// - 식재료 사진: 더 크게 보내도 VLM이 보는 양이 늘지 않아 1600px로 둔다 (#132)
export const COMPRESS_SETTINGS: Record<SourceType, CompressSettings> = {
  receipt: { maxSide: 2400, quality: 0.85 },
  order_capture: { maxSide: 2400, quality: 0.85, minWidth: 600 },
  photo: { maxSide: 1600, quality: 0.8 },
}

// 사진 보관함(recognition-images)이 받는 파일 하나의 최대 크기 (DB-3 마이그레이션의 file_size_limit)
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024

// 5MB를 넘으면 품질을 이만큼씩 낮춰 다시 내보낸다. MIN_QUALITY까지 내려도 넘으면 실패로 본다.
const QUALITY_STEP = 0.1
const MIN_QUALITY = 0.5

export class ImageDecodeError extends Error {
  constructor(cause?: unknown) {
    super("사진을 읽지 못함", { cause })
    this.name = "ImageDecodeError"
  }
}

/** 너무 긴 캡처. 줄이면 글자를 읽을 수 없어서 올리지 않는다 */
export class ImageTooLongError extends Error {
  constructor() {
    super("사진이 너무 긺")
    this.name = "ImageTooLongError"
  }
}

/** 긴 변을 maxSide로 줄였을 때 폭이 minWidth보다 좁아지는지. 작은 사진도 비율로 본다 */
export function isTooLong(width: number, height: number, sourceType: SourceType): boolean {
  const { maxSide, minWidth } = COMPRESS_SETTINGS[sourceType]
  return minWidth !== undefined && height * minWidth > width * maxSide
}

export async function compressImage(file: Blob, sourceType: SourceType): Promise<Blob> {
  const { maxSide, quality } = COMPRESS_SETTINGS[sourceType]
  const source = await decodeImage(file)

  try {
    if (isTooLong(source.width, source.height, sourceType)) throw new ImageTooLongError()

    const { width, height } = fitInside(source.width, source.height, maxSide)
    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height

    const ctx = canvas.getContext("2d")
    if (!ctx) throw new ImageDecodeError()
    // 투명한 PNG를 JPEG로 바꾸면 투명한 곳이 검게 나오므로 흰 바탕을 먼저 칠한다
    ctx.fillStyle = "#fff"
    ctx.fillRect(0, 0, width, height)
    ctx.imageSmoothingQuality = "high"
    ctx.drawImage(source.image, 0, 0, width, height)

    for (let q = quality; q >= MIN_QUALITY - 1e-9; q -= QUALITY_STEP) {
      const blob = await toJpeg(canvas, q)
      if (blob.size <= MAX_UPLOAD_BYTES) return blob
    }
    throw new ImageDecodeError(new Error("품질을 낮춰도 5MB를 넘음"))
  } finally {
    source.close()
  }
}

// 긴 변이 maxSide를 넘으면 비율을 지키며 줄인다. 작은 사진은 키우지 않는다.
export function fitInside(width: number, height: number, maxSide: number) {
  const scale = Math.min(1, maxSide / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

type DecodedImage = {
  image: CanvasImageSource
  width: number
  height: number
  close: () => void
}

// createImageBitmap에 imageOrientation: "from-image"를 주면 회전 정보를 반영해서 읽는다.
// 이걸 못 쓰는 브라우저는 <img>로 읽는다. <img>도 요즘 브라우저는 회전 정보를 반영해서 그린다.
async function decodeImage(file: Blob): Promise<DecodedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" })
      return {
        image: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        close: () => bitmap.close(),
      }
    } catch {
      // 아래 <img>로 한 번 더 해 본다
    }
  }

  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.decoding = "async"
    img.src = url
    await img.decode()
    return {
      image: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      close: () => URL.revokeObjectURL(url),
    }
  } catch (error) {
    URL.revokeObjectURL(url)
    // 안드로이드 크롬은 HEIC를 읽지 못한다. 그런 경우가 여기로 온다
    throw new ImageDecodeError(error)
  }
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new ImageDecodeError())),
      "image/jpeg",
      quality,
    )
  })
}
