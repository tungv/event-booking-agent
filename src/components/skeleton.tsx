import { twMerge } from "tailwind-merge";
import { skeletonStyles } from "@/components/styles";
export function Lines({
  count = 3,
  className = "",
}: {
  count?: number;
  className?: string;
}) {
  return (
    <div aria-hidden className={`grid gap-3 ${className}`}>
      {Array.from({ length: count }, (_, i) => i).map((i) => (
        <div
          key={i}
          className={twMerge(skeletonStyles, "h-4")}
          style={{ width: `${[92, 78, 85, 64][i % 4]}%` }}
        />
      ))}
    </div>
  );
}

export function Blocks({
  count = 3,
  height = "h-28",
}: {
  count?: number;
  height?: string;
}) {
  return (
    <div aria-hidden className="grid gap-4">
      {Array.from({ length: count }, (_, i) => i).map((i) => (
        <div
          key={i}
          className={twMerge(skeletonStyles, "rounded-xl", height)}
        />
      ))}
    </div>
  );
}
