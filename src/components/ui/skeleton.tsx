import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/**
 * Static placeholder block. Decorative by default, so callers own the single
 * accessible loading announcement for their region.
 */
export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn("rounded-md bg-ui-subtle", className)}
      {...props}
    />
  );
}
