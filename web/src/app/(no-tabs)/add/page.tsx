import Link from "next/link";
import { Camera, PencilLine, ReceiptText } from "lucide-react";
import { BackButton } from "@/components/back-button";
import { SOURCE_TYPE_LABELS, type SourceType } from "@/lib/source-type";

// 값을 SourceType으로 받아서, 주소에 틀린 종류가 들어가면 typecheck에서 걸리게 한다.
const photoHref = (sourceType: SourceType) =>
  `/add/photo?source_type=${sourceType}`;

// 등록 방식 세 가지. 영수증과 식재료 사진은 같은 사진 화면(/add/photo)으로 가고,
// 어느 쪽인지는 source_type(설계 문서 6장, recognitions.source_type과 같은 값)으로 넘긴다.
const METHODS = [
  {
    href: photoHref("receipt"),
    title: SOURCE_TYPE_LABELS.receipt,
    description: "마트 영수증으로 산 재료를 한 번에 등록",
    icon: ReceiptText,
  },
  {
    href: photoHref("photo"),
    title: SOURCE_TYPE_LABELS.photo,
    description: "재료나 포장지를 찍어서 등록",
    icon: Camera,
  },
  {
    href: "/add/manual",
    title: "직접 입력",
    description: "사전에서 찾아서 하나씩 등록",
    icon: PencilLine,
  },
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

      <ul className="flex flex-col gap-3 px-4 pt-2">
        {METHODS.map(({ href, title, description, icon: Icon }) => (
          <li key={href}>
            <Link
              href={href}
              className="flex items-center gap-4 rounded-xl border border-border p-4 active:bg-muted"
            >
              <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-muted">
                <Icon className="size-6" />
              </span>
              <span className="flex flex-col gap-0.5">
                <span className="font-semibold">{title}</span>
                <span className="text-sm text-muted-foreground">
                  {description}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
