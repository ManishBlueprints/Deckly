import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "../ui/button";

export interface ViewerPageNavigation {
  onPageChange?: (page: number, total: number) => void;
  onPreviousDocumentRequest?: () => void;
  paused: boolean;
}

export function ViewerPageControls({ page, total, onPrevious, onNext, canGoToPreviousDocument = false }: {
  page: number;
  total: number;
  onPrevious: () => void;
  onNext: () => void;
  canGoToPreviousDocument?: boolean;
}) {
  const atFirstPage = page <= 1;
  const canOfferPrevious = atFirstPage && total > 0 && canGoToPreviousDocument;
  return (
    <nav aria-label="Page navigation"
      className="absolute bottom-[max(0.5rem,env(safe-area-inset-bottom))] left-2 z-20 flex w-[9.75rem] max-w-52 items-center justify-between gap-0.5 rounded-xl border border-ui-border bg-ui-surface/85 p-1 backdrop-blur-md sm:w-auto md:left-1/2 md:-translate-x-1/2">
      <Button type="button" variant="secondary" size="icon"
        aria-label={canOfferPrevious ? "Show previous document" : "Previous page"}
        className="size-9 shrink-0 bg-transparent shadow-none" onClick={onPrevious}
        disabled={atFirstPage && !canOfferPrevious}>
        <ChevronLeft />
      </Button>
      <span aria-live="polite" className="min-w-0 truncate px-1 text-center text-xs tabular-nums text-ui-muted sm:text-sm">
        {total > 0 ? `Page ${page} of ${total}` : "Loading…"}
      </span>
      <Button type="button" variant="secondary" size="icon" aria-label="Next page"
        className="size-9 shrink-0 bg-transparent shadow-none" onClick={onNext} disabled={page >= total}>
        <ChevronRight />
      </Button>
    </nav>
  );
}
