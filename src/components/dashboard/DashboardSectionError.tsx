import { cn } from "../../lib/utils";

interface DashboardSectionErrorProps {
  title: string;
  message: string;
  onRetry: () => void;
  className?: string;
  compact?: boolean;
}

export function DashboardSectionError({
  title,
  message,
  onRetry,
  className,
  compact = false,
}: DashboardSectionErrorProps) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col gap-3 rounded-[14px] border border-ui-destructive/25 bg-ui-destructive/5 text-left sm:flex-row sm:items-center sm:justify-between",
        compact ? "p-4" : "p-5",
        className,
      )}
    >
      <div className="min-w-0 space-y-1">
        <p className="text-sm font-semibold text-ui-text">{title}</p>
        <p className="text-xs leading-relaxed text-ui-muted">{message}</p>
      </div>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex h-9 shrink-0 items-center justify-center rounded-[10px] border border-ui-border bg-ui-surface px-4 text-xs font-semibold text-ui-text shadow-[var(--ui-shadow-control)] transition-colors hover:bg-ui-subtle"
      >
        Retry
      </button>
    </div>
  );
}
