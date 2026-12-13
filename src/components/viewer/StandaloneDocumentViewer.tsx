import { Link } from "react-router-dom";
import { ArrowLeft, Bookmark, BookmarkCheck, FileText, MessageSquareText } from "lucide-react";
import type { Deck } from "../../types";
import type { FeatureContext } from "../../services/productAnalytics";
import { cn } from "../../lib/utils";
import { DeckDownloadButton } from "./DeckDownloadButton";
import { DocumentProcessingState, DocumentViewerLayout, ViewerSummaryButton } from "./DocumentViewerLayout";
import DeckViewer from "./DeckViewer";
import ImageDeckViewer from "./ImageDeckViewer";

interface StandaloneDocumentViewerProps {
  deck: Deck;
  isOwner: boolean;
  viewerEmail?: string;
  exitTo: string;
  exitLabel: string;
  isSaved: boolean;
  isSaving: boolean;
  onSave: () => void;
  onNotes: () => void;
  onSummary: () => void;
  summaryLoading?: boolean;
  onDownload: (requestId: string) => Promise<{ downloadUrl: string; filename: string }>;
  downloadAnalytics?: FeatureContext;
  navigationPaused?: boolean;
  warning?: string | null;
}

const toolbarAction = "inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-ui-muted transition-colors hover:bg-ui-subtle hover:text-ui-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ui-focus disabled:opacity-60 sm:px-3";

export function StandaloneDocumentViewer({
  deck, isOwner, viewerEmail, exitTo, exitLabel, isSaved, isSaving, onSave, onNotes,
  onSummary, summaryLoading, onDownload, downloadAnalytics, navigationPaused, warning,
}: StandaloneDocumentViewerProps) {
  const interactive = deck.display_mode === "interactive" || (Array.isArray(deck.pages) && deck.pages.length > 0);
  const preparing = interactive && (deck.status === "PENDING" || deck.status === "CONVERTING");
  const Viewer = interactive ? ImageDeckViewer : DeckViewer;
  return (
    <DocumentViewerLayout
      actions={<>
        <Link to={exitTo} className={toolbarAction}>
          <ArrowLeft size={16} aria-hidden="true" />
          <span className="sr-only sm:not-sr-only">{exitLabel}</span>
        </Link>
        <button type="button" onClick={onSave} disabled={isSaving}
          className={cn(toolbarAction, isSaved && "bg-ui-primary/10 text-ui-primary")}>
          {isSaved ? <BookmarkCheck size={16} aria-hidden="true" /> : <Bookmark size={16} aria-hidden="true" />}
          <span className="sr-only sm:not-sr-only">{isSaving ? "Saving…" : isSaved ? "Saved" : "Save"}</span>
        </button>
        <button type="button" onClick={onNotes} className={toolbarAction}>
          <MessageSquareText size={16} aria-hidden="true" />
          <span className="sr-only sm:not-sr-only">Notes</span>
        </button>
        {deck.allow_download && (
          <DeckDownloadButton analyticsContext={downloadAnalytics} onRequestDownload={onDownload}
            className={cn(toolbarAction, "border-0 bg-transparent [&>span]:sr-only sm:[&>span]:not-sr-only")} />
        )}
      </>}
      summaryAction={<ViewerSummaryButton onClick={onSummary} disabled={summaryLoading} />}
      warning={warning}
      footer={
        <div className="pointer-events-none absolute bottom-[max(0.5rem,env(safe-area-inset-bottom))] right-2 z-20 w-fit max-w-[calc(100%-11.25rem)] rounded-xl border border-ui-border bg-ui-surface/85 px-2.5 py-2 backdrop-blur-md sm:right-4 md:max-w-[28%]">
          <div className="flex min-w-0 items-center gap-2">
            <FileText size={17} aria-hidden="true" className="shrink-0 text-ui-primary" />
            <p className="truncate text-xs font-semibold sm:text-sm" title={deck.title}>{deck.title}</p>
          </div>
        </div>
      }
    >
      {preparing ? (
        <DocumentProcessingState converting={deck.status === "CONVERTING"} />
      ) : (
        <Viewer key={deck.id} deck={deck} isOwner={isOwner} viewerEmail={viewerEmail}
          pageNavigation={{ paused: navigationPaused === true }} />
      )}
    </DocumentViewerLayout>
  );
}
