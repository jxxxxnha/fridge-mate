import { ExternalLink } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import type { RecipeSnsDetail } from "@/lib/recipe-social";
import { cn } from "@/lib/utils";

// SNS 레시피의 채널명과 원본 영상 링크 (#292).
// 영상은 새 창으로 연다. 이 화면이 그대로 남아서, 돌아오면 보던 조리 순서와 [요리 완료]를 이어서 쓴다.
// 영상이 내려갔거나 주소가 맞지 않으면 링크만 빼고 채널명은 남긴다
export function RecipeSource({ sns }: { sns: RecipeSnsDetail }) {
  return (
    <div className="flex items-center justify-between gap-3 border-y border-line py-3">
      <p className="min-w-0 text-[15px] font-semibold break-keep wrap-anywhere">
        {sns.channelName}
        <span className="block text-[13px] font-normal text-ink-sub">{sns.platform}</span>
      </p>
      {sns.videoUrl && (
        <a
          href={sns.videoUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(buttonVariants({ variant: "sub", size: "cta" }), "h-11")}
        >
          원본 영상
          <span className="sr-only"> (새 창)</span>
          <ExternalLink aria-hidden className="size-4.5" />
        </a>
      )}
    </div>
  );
}
