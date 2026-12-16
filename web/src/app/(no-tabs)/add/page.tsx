import { Camera, PencilLine, ReceiptText } from "lucide-react";
import { BackButton } from "@/components/back-button";
import { SOURCE_TYPE_LABELS, type SourceType } from "@/lib/source-type";
import { StartRegistrationLink } from "./start-registration-link";

// 값을 SourceType으로 받아서, 주소에 틀린 종류가 들어가면 typecheck에서 걸리게 한다.
const photoHref = (sourceType: SourceType) =>
  `/add/photo?source_type=${sourceType}`;

// 등록 방식 세 가지. 영수증과 식재료 사진은 같은 사진 화면(/add/photo)으로 가고,
// 어느 쪽인지는 source_type(설계 문서 6장, recognitions.source_type과 같은 값)으로 넘긴다.
// DESIGN.md 1장대로 선택지마다 설명을 붙이지 않고 아이콘 + 이름만 둔다.
const METHODS = [
  { source: "receipt", href: photoHref("receipt"), label: SOURCE_TYPE_LABELS.receipt, icon: ReceiptText },
  { source: "photo", href: photoHref("photo"), label: SOURCE_TYPE_LABELS.photo, icon: Camera },
  { source: "manual", href: "/add/manual", label: "직접 입력", icon: PencilLine },
] as const;

// 등록 방식 선택 화면 (+ 버튼으로 들어온다).
// 탭 바가 없으니 닫기(X)로 왔던 화면에 돌아간다. 휴대폰 뒤로가기도 같다.
export default function AddPage() {
  return (
    <div className="flex flex-col">
      <header className="flex h-14 items-center gap-1 px-2">
        <BackButton icon="close" />
        <h1 className="text-lg font-semibold">식재료 등록</h1>
      </header>

      {/* 카드로 감싸지 않고 구분선 있는 목록으로 둔다 (DESIGN.md 3장). 한 줄 높이 56px */}
      <ul className="divide-y divide-border border-y border-border">
        {METHODS.map(({ source, href, label, icon: Icon }) => (
          <li key={href}>
            <StartRegistrationLink
              source={source}
              href={href}
              className="flex h-14 items-center gap-3 px-4 text-base active:bg-muted"
            >
              <Icon className="size-6" />
              {label}
            </StartRegistrationLink>
          </li>
        ))}
      </ul>
    </div>
  );
}
