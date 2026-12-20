import Link from "next/link";
import type { StorageType } from "@/lib/expiry";
import { STORAGE_TYPE_LABELS } from "@/lib/review-draft";
import { SectionHeader } from "./section-header";

const STORAGE_ORDER: StorageType[] = ["fridge", "freezer", "room"];

// 냉장고 현황 (HOME-1). 보관 위치별 재료 수이고, 누르면 그 보관 위치 탭의 내 냉장고로 간다.
// 0개인 위치도 0으로 두어 칸 자리가 바뀌지 않게 한다.
// 임시 모양이다. 냉장고 탭 디자인을 새로 정하면 이 파일만 바꾼다
export function StorageSummary({ counts }: { counts: Record<StorageType, number> }) {
  return (
    <section aria-labelledby="home-storage" className="flex flex-col gap-2 px-4">
      <SectionHeader id="home-storage" title="냉장고 현황" />
      <ul className="grid grid-cols-3 divide-x divide-border overflow-hidden rounded-lg border border-border">
        {STORAGE_ORDER.map((type) => (
          <li key={type}>
            <Link
              href={`/fridge?tab=${type}`}
              className="flex h-16 flex-col items-center justify-center gap-0.5 active:bg-muted"
            >
              <span className="text-sm text-muted-foreground">{STORAGE_TYPE_LABELS[type]}</span>
              <span className="text-lg font-semibold tabular-nums">{counts[type]}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
