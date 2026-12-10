import { cn } from "@/lib/utils";

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("animate-pulse rounded bg-white/8", className)} />;
}

// Exactly one line box tall in the text style it is given, so the real text replaces it without moving anything.
export function SkeletonLine({ className, width }: { className?: string; width: string }) {
  return (
    <div aria-hidden="true" className={cn("flex h-[1lh] items-center", className)}>
      <Skeleton className={cn("h-[0.75em]", width)} />
    </div>
  );
}
