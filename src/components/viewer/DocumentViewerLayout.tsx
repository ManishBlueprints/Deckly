import type { ReactNode, Ref } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "../ui/button";
import { RoomAppearanceMenu } from "./RoomAppearanceMenu";

interface DocumentViewerLayoutProps {
  actions: ReactNode;
  summaryAction: ReactNode;
  footer?: ReactNode;
  overlayHostRef?: Ref<HTMLDivElement>;
  warning?: string | null;
  children: ReactNode;
}

export function DocumentViewerLayout({ actions, summaryAction, footer, overlayHostRef, warning, children }: DocumentViewerLayoutProps) {
  return (
    <div className="relative min-h-0 min-w-0 flex-1 bg-ui-canvas text-ui-text">
      <header className="pointer-events-none absolute inset-x-2 top-[max(0.5rem,env(safe-area-inset-top))] z-30 flex items-start justify-between gap-2 sm:inset-x-4">
        <div className="pointer-events-auto flex items-center gap-1 rounded-xl border border-ui-border bg-ui-surface/85 p-1 backdrop-blur-md">
          {actions}
        </div>
        <div className="pointer-events-auto flex items-center gap-1 rounded-xl border border-ui-border bg-ui-surface/85 p-1 backdrop-blur-md">
          {summaryAction}
          <RoomAppearanceMenu />
        </div>
      </header>
      {warning && (
        <p role="status" className="pointer-events-none absolute inset-x-3 top-[calc(3.75rem+env(safe-area-inset-top))] z-20 ml-auto w-fit max-w-md rounded-lg border border-ui-warning/30 bg-ui-elevated px-3 py-2 text-sm text-ui-warning">
          {warning}
        </p>
      )}
      <div className="h-full min-h-0 overflow-hidden pb-[calc(3.75rem+env(safe-area-inset-bottom))] pt-[calc(3rem+env(safe-area-inset-top))]">
        {children}
      </div>
      {footer}
      {overlayHostRef && <div ref={overlayHostRef} />}
    </div>
  );
}

export function ViewerSummaryButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <Button type="button" variant="ghost" size="sm" className="gap-1 px-1.5 text-xs text-ui-primary sm:gap-2 sm:px-3 sm:text-[13px]"
      disabled={disabled} onClick={onClick}>
      <Sparkles aria-hidden="true" /> AI Summary
    </Button>
  );
}

export function DocumentProcessingState({ converting }: { converting: boolean }) {
  return (
    <div role="status" className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
      <Loader2 size={24} aria-hidden="true" className="animate-spin text-ui-primary" />
      <p className="text-sm font-semibold">{converting ? "Converting document…" : "Preparing document…"}</p>
      <p className="text-sm text-ui-muted">The pages will be available after processing finishes.</p>
    </div>
  );
}
