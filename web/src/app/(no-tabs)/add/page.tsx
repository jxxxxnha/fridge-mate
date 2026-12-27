import Image from "next/image";
import { ChevronRight, Smartphone } from "lucide-react";
import { SOURCE_TYPE_LABELS, type SourceType } from "@/lib/source-type";
import { FlowScreen } from "@/components/flow-screen";
import { StartRegistrationLink } from "./start-registration-link";

// 값을 SourceType으로 받아서, 주소에 틀린 종류가 들어가면 typecheck에서 걸리게 한다.
const photoHref = (sourceType: SourceType) =>
  `/add/photo?source_type=${sourceType}`;

// 등록 방식 네 가지. 영수증, 식재료 사진, 주문내역 캡처는 같은 사진 화면(/add/photo)으로 가고,
// 어느 것인지는 source_type(설계 문서 6장, recognitions.source_type과 같은 값)으로 넘긴다.
// DESIGN.md 1장대로 선택지마다 설명을 붙이지 않고 그림 + 이름만 둔다 (시안에는 설명 한 줄이 있다).
const METHODS = [
  { source: "receipt", href: photoHref("receipt"), label: SOURCE_TYPE_LABELS.receipt, image: "/register/receipt.webp" },
  { source: "photo", href: photoHref("photo"), label: SOURCE_TYPE_LABELS.photo, image: "/register/photo.webp" },
  // 시안에 없어서 그림이 아직 없다. 그림을 받기 전까지 아이콘을 둔다 (docs/design/README.md)
  { source: "order_capture", href: photoHref("order_capture"), label: SOURCE_TYPE_LABELS.order_capture, image: null },
  { source: "manual", href: "/add/manual", label: "직접 입력", image: "/register/manual.webp" },
] as const;

// 등록 방식 선택 화면 (+ 버튼으로 들어온다).
// 탭 바가 없으니 닫기(X)로 왔던 화면에 돌아간다. 휴대폰 뒤로가기도 같다.
export default function AddPage() {
  return (
    <FlowScreen title="식재료 등록" icon="close">
      {/* 카드로 감싸지 않고 구분선 있는 목록으로 둔다 (DESIGN.md 3장) */}
      <ul className="px-5 pt-2">
        {METHODS.map(({ source, href, label, image }) => (
          <li key={href} className="border-b border-line last:border-b-0">
            {/* 누를 때의 바탕은 화면 끝까지 닿고, 구분선은 안쪽에만 있다 */}
            <StartRegistrationLink
              source={source}
              href={href}
              className="-mx-5 flex min-h-22 items-center gap-3.5 px-5 active:bg-ink/5"
            >
              {/* 이름이 옆에 있어 읽기 프로그램에는 알리지 않는다 */}
              {image ? (
                <Image
                  src={image}
                  alt=""
                  width={64}
                  height={64}
                  // 이미 작게 줄여 둔 파일이라 서버에서 다시 줄이지 않는다. 첫 화면에 바로 보이는 그림이라 미루지 않고 받는다
                  unoptimized
                  loading="eager"
                  className="size-16 shrink-0 drop-shadow-method"
                />
              ) : (
                <span className="flex size-16 shrink-0 items-center justify-center text-ink-sub">
                  <Smartphone aria-hidden className="size-10" strokeWidth={1.6} />
                </span>
              )}
              <span className="min-w-0 flex-1 text-base font-bold">{label}</span>
              <ChevronRight className="size-4.5 shrink-0 text-ink-muted" aria-hidden />
            </StartRegistrationLink>
          </li>
        ))}
      </ul>
    </FlowScreen>
  );
}
