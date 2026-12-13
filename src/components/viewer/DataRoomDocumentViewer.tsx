import { useCallback, useState, type ReactNode } from "react";
import { FileText } from "lucide-react";
import type { Deck } from "../../types";
import type { AiRoomAccess } from "../../services/aiScopeResolutionBuilder";
import { DataRoomSidebar } from "./DataRoomSidebar";
import { getRoomDecksInBrowseOrder, type DataRoomSidebarSection } from "./dataRoomSidebarUtils";
import DeckViewer from "./DeckViewer";
import ImageDeckViewer from "./ImageDeckViewer";
import { DocumentProcessingState, DocumentViewerLayout } from "./DocumentViewerLayout";
import { RoomAiSummary } from "./RoomAiSummary";

interface DataRoomDocumentViewerProps {
  roomId: string;
  roomName: string;
  roomIconUrl?: string | null;
  sections: DataRoomSidebarSection[];
  selectedDeck: Deck | null;
  onSelectDeck: (deck: Deck) => void;
  viewerEmail?: string;
  isOwner?: boolean;
  roomAccess?: AiRoomAccess;
  navigationPaused?: boolean;
  children: ReactNode;
}

export function DataRoomDocumentViewer({
  roomId, roomName, roomIconUrl, sections, selectedDeck, onSelectDeck, viewerEmail, isOwner, roomAccess, navigationPaused, children,
}: DataRoomDocumentViewerProps) {
  const [open, setOpen] = useState(false);
  const [summaryHost, setSummaryHost] = useState<HTMLDivElement | null>(null);
  const [finishedDeckId, setFinishedDeckId] = useState<string | null>(null);
  const [showPrevious, setShowPrevious] = useState(false);
  const deckId = selectedDeck?.id ?? null;
  const availableDecks = getRoomDecksInBrowseOrder(sections);
  const deckIndex = availableDecks.findIndex(deck => deck.id === deckId);
  const hasImages = !!selectedDeck?.pages?.length;
  const convertingInteractive = !hasImages && selectedDeck?.display_mode === "interactive" && selectedDeck.status === "CONVERTING";
  const embeddedDocument = !convertingInteractive && !!selectedDeck?.file_type && selectedDeck.file_type !== "pdf" && !hasImages;
  const onPageChange = useCallback((page: number, total: number) => {
    setFinishedDeckId(total > 0 && page === total ? deckId : null);
    setShowPrevious(false);
  }, [deckId]);
  const Viewer = hasImages ? ImageDeckViewer : DeckViewer;

  return (
    <DocumentViewerLayout actions={children}
      overlayHostRef={setSummaryHost}
      summaryAction={selectedDeck && <RoomAiSummary key={selectedDeck.id} deck={selectedDeck}
        isOwner={isOwner} roomAccess={roomAccess} panelHost={summaryHost} />}
      footer={
        <DataRoomSidebar roomName={roomName} roomIconUrl={roomIconUrl}
          sections={sections} availableDecks={availableDecks} selectedDeck={selectedDeck}
          onSelectDeck={deck => {
            if (deck.id !== deckId) {
              setFinishedDeckId(null);
              setShowPrevious(false);
              onSelectDeck(deck);
            }
          }}
          atDocumentEnd={deckId !== null && finishedDeckId === deckId}
          showPrevious={showPrevious}
          onDismissPrevious={() => setShowPrevious(false)}
          embeddedDocument={embeddedDocument} open={open} onOpenChange={setOpen} />
      }>
        {convertingInteractive ? <DocumentProcessingState converting /> : selectedDeck ? (
          <Viewer key={selectedDeck.id} deck={selectedDeck} dataRoomId={roomId} isOwner={isOwner}
            viewerEmail={viewerEmail} pageNavigation={{
              onPageChange,
              onPreviousDocumentRequest: deckIndex > 0 ? () => setShowPrevious(true) : undefined,
              paused: open || navigationPaused === true,
            }} />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-ui-muted">
            <FileText size={28} aria-hidden="true" />
            <p className="text-sm">Select a document to view</p>
          </div>
        )}
    </DocumentViewerLayout>
  );
}
