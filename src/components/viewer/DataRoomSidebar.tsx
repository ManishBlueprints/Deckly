import { useEffect, useRef } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronDown, FileText, FolderOpen, List, X } from "lucide-react";
import type { Deck } from "../../types";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "../ui/dialog";
import type { DataRoomSidebarSection } from "./dataRoomSidebarUtils";

interface DataRoomSidebarProps {
  roomName: string;
  roomIconUrl?: string | null;
  sections: DataRoomSidebarSection[];
  availableDecks: Deck[];
  selectedDeck: Deck | null;
  onSelectDeck: (deck: Deck) => void;
  atDocumentEnd: boolean;
  showPrevious: boolean;
  onDismissPrevious: () => void;
  embeddedDocument: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function DataRoomSidebar({
  roomName, roomIconUrl, sections, availableDecks, selectedDeck, onSelectDeck,
  atDocumentEnd, showPrevious, onDismissPrevious, embeddedDocument, open, onOpenChange,
}: DataRoomSidebarProps) {
  const selectedDeckId = selectedDeck?.id;
  const index = availableDecks.findIndex(deck => deck.id === selectedDeckId);
  const nextDeck = index >= 0 ? availableDecks[index + 1] : undefined;
  const previousDeck = showPrevious && index > 0 ? availableDecks[index - 1] : undefined;
  const previousPromptOpen = !!previousDeck;
  const destination = previousDeck ?? (atDocumentEnd || embeddedDocument ? nextDeck : undefined);
  const browseButton = useRef<HTMLButtonElement>(null);
  const previousButton = useRef<HTMLButtonElement>(null);
  const previousTrigger = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!previousPromptOpen) return;
    previousTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    previousButton.current?.focus();
  }, [previousPromptOpen]);

  const dismissPrevious = () => {
    onDismissPrevious();
    const trigger = previousTrigger.current;
    (trigger && trigger !== document.body && trigger.isConnected ? trigger : browseButton.current)?.focus();
  };

  return (
    <footer className="pointer-events-none absolute bottom-[max(0.5rem,env(safe-area-inset-bottom))] right-2 z-40 w-[calc(100%-11.25rem)] max-w-sm sm:right-4 md:w-auto md:min-w-64 md:max-w-[min(24rem,calc(50%-8rem))]">
      <div className="relative">
        {destination && (
          <div
            className="pointer-events-auto absolute bottom-full right-0 mb-2 flex w-[min(26rem,calc(100vw-1rem))] flex-wrap items-center justify-between gap-2 rounded-xl border border-ui-primary/30 bg-ui-elevated/95 p-2.5 shadow-[var(--ui-shadow-surface)] backdrop-blur-md sm:flex-nowrap sm:gap-3 sm:px-3"
            onKeyDown={event => {
              if (previousDeck && event.key === "Escape") {
                event.stopPropagation();
                dismissPrevious();
              }
            }}
          >
            <div className="min-w-0">
              <p className="text-xs font-medium text-ui-primary">{previousDeck ? "Go back to" : "Up next"}</p>
              <p className="line-clamp-2 break-words text-sm font-semibold text-ui-text" title={destination.title}>{destination.title}</p>
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-1">
              <Button ref={previousDeck ? previousButton : undefined} type="button"
                size="sm" className="px-3" onClick={() => {
                  onSelectDeck(destination);
                  browseButton.current?.focus();
                }}>
                {previousDeck ? <><ArrowLeft aria-hidden="true" /> Previous document</> : <>Next document <ArrowRight aria-hidden="true" /></>}
              </Button>
              {previousDeck && (
                <Button type="button" size="icon" variant="ghost" className="size-9"
                  aria-label="Dismiss previous document" onClick={dismissPrevious}><X /></Button>
              )}
            </div>
          </div>
        )}
        <div className="pointer-events-auto flex min-w-0 items-center gap-1.5 rounded-xl border border-ui-border bg-ui-surface/85 p-1.5 backdrop-blur-md sm:gap-2.5 sm:px-2">
          <div className="hidden size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-ui-subtle text-ui-primary sm:flex">
            {roomIconUrl ? <img src={roomIconUrl} alt="" className="h-full w-full object-cover" /> : <FolderOpen size={19} aria-hidden="true" />}
          </div>
          <div className="min-w-0 flex-1" aria-live="polite" aria-atomic="true">
            <p className="hidden truncate text-xs font-medium text-ui-muted sm:block" title={roomName}>{roomName}</p>
            <p className="truncate text-xs font-semibold text-ui-text sm:text-sm" title={selectedDeck?.title}>{selectedDeck?.title || "No document selected"}</p>
            <div className="flex flex-wrap gap-x-2 text-[11px] tabular-nums text-ui-muted sm:text-xs">
              <span>{index >= 0 ? `Document ${index + 1} of ${availableDecks.length}` : `${availableDecks.length} documents`}</span>
              {index >= 0 && atDocumentEnd && !nextDeck && <span className="font-medium text-ui-primary">End of room</span>}
            </div>
          </div>
          <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogTrigger asChild>
              <Button ref={browseButton} type="button" variant="ghost" size="sm"
                className="size-9 shrink-0 p-0 sm:w-auto sm:px-2" aria-label="Browse documents" title="Browse documents">
                <List aria-hidden="true" />
                <span className="hidden lg:inline">Documents</span>
              </Button>
            </DialogTrigger>
            <DialogContent presentation="sheet-bottom"
              className="mx-auto max-h-[min(70dvh,36rem)] max-w-3xl pb-[env(safe-area-inset-bottom)]">
              <DialogHeader>
                <DialogTitle>Browse documents</DialogTitle>
                <DialogDescription>{roomName} · {availableDecks.length} {availableDecks.length === 1 ? "document" : "documents"}</DialogDescription>
              </DialogHeader>
              <DialogBody className="space-y-4 px-4 sm:px-6">
                {availableDecks.length === 0 && <p className="text-sm text-ui-muted">No documents are available in this room.</p>}
                {sections.map(section => {
                  const isFolder = section.icon === "folder";
                  const rows = section.documents.map(({ deck, deck_id }) => {
                    if (!deck) return null;
                    const current = deck.id === selectedDeckId;
                    const pageCount = deck.pages?.length || deck.page_count;
                    return (
                      <li key={deck_id}>
                        <button type="button" aria-current={current ? "true" : undefined}
                          className={cn(
                            "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-ui-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ui-focus",
                            current && "bg-ui-primary/10 hover:bg-ui-primary/10",
                          )}
                          onClick={() => {
                            onSelectDeck(deck);
                            onOpenChange(false);
                          }}>
                          <FileText size={18} aria-hidden="true" className={cn("shrink-0 text-ui-muted", current && "text-ui-primary")} />
                          <span className="min-w-0 flex-1">
                            <span className="block break-words text-sm font-medium">{deck.title}</span>
                            {pageCount ? <span className="text-xs text-ui-muted">{pageCount} {pageCount === 1 ? "page" : "pages"}</span> : null}
                          </span>
                          {current && <Check size={17} aria-hidden="true" className="shrink-0 text-ui-primary" />}
                        </button>
                      </li>
                    );
                  });
                  if (!rows.some(Boolean)) return null;
                  return isFolder ? (
                    <details key={section.id} open={!!selectedDeckId && section.documents.some(({ deck }) => deck?.id === selectedDeckId)} className="group">
                      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-ui-muted hover:bg-ui-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ui-focus [&::-webkit-details-marker]:hidden">
                        <FolderOpen size={17} aria-hidden="true" />
                        <span className="min-w-0 flex-1 break-words">{section.title}</span>
                        <span className="text-xs tabular-nums">{rows.filter(Boolean).length}</span>
                        <ChevronDown size={16} aria-hidden="true" className="group-open:rotate-180" />
                      </summary>
                      <ul className="mt-1 space-y-1">{rows}</ul>
                    </details>
                  ) : (
                    <ul key={section.id} className="space-y-1">{rows}</ul>
                  );
                })}
              </DialogBody>
            </DialogContent>
          </Dialog>
        </div>
      </div>
    </footer>
  );
}
