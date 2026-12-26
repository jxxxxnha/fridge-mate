import { FlowScreen } from "@/components/flow-screen";

export default function RecipeNotFound() {
  return (
    <FlowScreen fallback="/recipes">
      <p className="px-5 text-[17px] font-bold">찾을 수 없음</p>
    </FlowScreen>
  );
}
