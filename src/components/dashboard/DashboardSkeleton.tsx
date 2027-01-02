import { Skeleton } from "../ui/skeleton";

export function DashboardPlaceholderBlocks() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-8">
      <div className="rounded-[24px] border border-ui-border bg-ui-surface p-6 shadow-[var(--ui-shadow-surface)] sm:p-8">
        <Skeleton className="h-8 w-52 max-w-full sm:h-10 sm:w-72" />
        <Skeleton className="mt-4 h-4 w-full max-w-md" />
        <Skeleton className="mt-2 h-4 w-3/4 max-w-sm" />
      </div>

      <div className="space-y-8">
        <div className="space-y-6">
          <Skeleton className="h-7 w-56" />
          <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12">
            <div className="grid grid-rows-3 gap-6 lg:col-span-4">
              {Array.from({ length: 3 }).map((_, index) => (
                <div
                  key={index}
                  className="rounded-[18px] border border-ui-border bg-ui-surface p-6 shadow-[var(--ui-shadow-control)]"
                >
                  <div className="flex items-start justify-between">
                    <Skeleton className="h-3 w-20" />
                    <Skeleton className="size-4 rounded-full" />
                  </div>
                  <Skeleton className="mt-4 h-8 w-20" />
                </div>
              ))}
            </div>
            <div className="min-h-[380px] rounded-[24px] border border-ui-border bg-ui-surface p-6 lg:col-span-8">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="space-y-2">
                  <Skeleton className="h-5 w-44" />
                  <Skeleton className="h-3 w-56 max-w-full" />
                </div>
                <Skeleton className="h-8 w-44" />
              </div>
              <Skeleton className="mt-8 h-64 w-full sm:h-72" />
            </div>
          </div>
        </div>

        <div className="rounded-[16px] border border-ui-border bg-ui-surface p-5 shadow-[var(--ui-shadow-control)] sm:p-6">
          <div className="flex items-center justify-between">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-9 w-32" />
          </div>
          <div className="mt-5 space-y-2">
            {Array.from({ length: 3 }).map((_, index) => (
              <Skeleton key={index} className="h-14 w-full rounded-[10px]" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function DashboardContentSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[1440px] px-4 pb-12 pt-6 sm:px-6 lg:px-10 lg:pt-8">
      <p role="status" className="sr-only">
        Loading your dashboard
      </p>
      <DashboardPlaceholderBlocks />
    </div>
  );
}
