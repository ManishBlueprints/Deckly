import { DashboardPlaceholderBlocks } from "../dashboard/DashboardSkeleton";
import { Skeleton } from "../ui/skeleton";
import { cn } from "../../lib/utils";

interface WorkspaceSkeletonProps {
  slow?: boolean;
  onRetry?: () => void;
}

function readCollapsedPreference() {
  try {
    return localStorage.getItem("sidebar-collapsed") === "true";
  } catch {
    return false;
  }
}

/**
 * Neutral startup frame for the dashboard entry paths. It mirrors WorkspaceShell
 * dimensions without rendering real navigation, account data, or modal hosts.
 */
export function WorkspaceSkeleton({ slow = false, onRetry }: WorkspaceSkeletonProps) {
  const collapsed = readCollapsedPreference();

  return (
    <div className="ui-shell flex h-dvh overflow-hidden bg-ui-canvas font-sans text-ui-text">
      <aside
        aria-hidden="true"
        className={cn(
          "relative hidden h-dvh shrink-0 flex-col border-r border-ui-border bg-ui-surface md:flex",
          collapsed ? "w-[76px]" : "w-[282px]",
        )}
      >
        <div
          className={cn(
            "flex h-[88px] items-center border-b border-ui-border px-5",
            collapsed ? "justify-center" : "gap-3",
          )}
        >
          <Skeleton className="size-9 rounded-[10px]" />
          {!collapsed && <Skeleton className="h-7 w-24" />}
        </div>

        <div className="px-4 pt-4">
          <Skeleton className={cn("h-12 w-full rounded-[12px]", collapsed && "px-0")} />
        </div>

        <div className="flex-1 space-y-1.5 px-3 py-7">
          {Array.from({ length: 4 }).map((_, index) => (
            <div
              key={index}
              className={cn("flex h-12 items-center", collapsed ? "justify-center" : "gap-2.5 px-2.5")}
            >
              <Skeleton className="size-8 shrink-0 rounded-md" />
              {!collapsed && <Skeleton className="h-4 w-24" />}
            </div>
          ))}
        </div>

        <div className="space-y-3 border-t border-ui-border p-4">
          <div className={cn("flex h-11 items-center", collapsed ? "justify-center" : "gap-3 px-3")}>
            <Skeleton className="size-5 rounded-md" />
            {!collapsed && <Skeleton className="h-4 w-28" />}
          </div>
          <div
            className={cn(
              "flex items-center rounded-[14px] bg-ui-subtle py-3",
              collapsed ? "justify-center px-2" : "gap-3 px-3",
            )}
          >
            <Skeleton className="size-10 shrink-0 rounded-full" />
            {!collapsed && (
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-3 w-16" />
              </div>
            )}
          </div>
        </div>
      </aside>

      <main className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto pb-[calc(80px+env(safe-area-inset-bottom))] md:pb-0">
        <header
          aria-hidden="true"
          className="sticky top-0 z-[var(--ui-layer-sticky)] flex h-[88px] items-center justify-between border-b border-ui-border bg-ui-canvas/95 px-4 backdrop-blur sm:px-6 lg:px-8"
        >
          <div className="flex items-center gap-2.5 md:hidden">
            <Skeleton className="size-9 rounded-[10px]" />
            <Skeleton className="h-6 w-20" />
          </div>
          <Skeleton className="ml-auto mr-2 hidden h-11 w-[264px] rounded-[12px] sm:block" />
          <div className="flex items-center gap-1.5">
            <Skeleton className="size-11 rounded-[12px]" />
            <Skeleton className="size-11 rounded-[12px] md:hidden" />
            <Skeleton className="hidden size-11 rounded-[12px] md:block" />
            <Skeleton className="ml-2 hidden h-11 w-32 rounded-[12px] md:block" />
          </div>
        </header>

        <div className="mx-auto w-full max-w-[1440px] px-4 pb-12 pt-6 sm:px-6 lg:px-10 lg:pt-8">
          {slow ? (
            <div
              role="status"
              className="mb-6 flex flex-col gap-3 rounded-[14px] border border-ui-border bg-ui-surface p-4 text-left shadow-[var(--ui-shadow-control)] sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="space-y-1">
                <p className="text-sm font-semibold text-ui-text">Still connecting to your workspace…</p>
                <p className="text-xs text-ui-muted">
                  This can take a few extra seconds on a slow connection.
                </p>
              </div>
              {onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex h-10 shrink-0 items-center justify-center rounded-[10px] bg-ui-primary px-4 text-xs font-semibold text-ui-primary-text transition-all hover:brightness-105"
                >
                  Retry
                </button>
              )}
            </div>
          ) : (
            <p role="status" className="sr-only">
              Loading your dashboard
            </p>
          )}
          <DashboardPlaceholderBlocks />
        </div>
      </main>

      <nav
        aria-hidden="true"
        className="fixed inset-x-0 bottom-0 z-[var(--ui-layer-shell)] grid grid-cols-5 border-t border-ui-border bg-ui-elevated/95 px-2 pb-[env(safe-area-inset-bottom)] shadow-[var(--ui-shadow-overlay)] backdrop-blur-xl md:hidden"
      >
        {Array.from({ length: 5 }).map((_, index) => (
          <div key={index} className="flex min-h-[72px] items-center justify-center">
            <Skeleton className={index === 2 ? "size-12 rounded-[14px]" : "size-8 rounded-[10px]"} />
          </div>
        ))}
      </nav>
    </div>
  );
}
