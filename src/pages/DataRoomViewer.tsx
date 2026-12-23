import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useParams, Link } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  ArrowLeft,
  AlertCircle,
  Bookmark,
  BookmarkCheck,
  Check,
  MessageSquareText,
} from "lucide-react";
import AccessGate from "../components/viewer/AccessGate";
import { AuthModal } from "../components/auth/AuthModal";
import { DataRoomDocumentViewer } from "../components/viewer/DataRoomDocumentViewer";
import { buildDataRoomSidebarSections, getRoomDecksInBrowseOrder } from "../components/viewer/dataRoomSidebarUtils";
import { RoomNotesSidebar } from "../components/viewer/RoomNotesSidebar";
import { DeckDownloadButton } from "../components/viewer/DeckDownloadButton";
import { dataRoomService } from "../services/dataRoomService";
import { dataRoomFolderService } from "../services/dataRoomFolderService";
import { dataRoomLibraryService } from "../services/dataRoomLibraryService";
import { analyticsService } from "../services/analyticsService";
import { productAnalytics } from "../services/productAnalytics";
import { supabase } from "../services/supabase";
import { useAuth } from "../contexts/AuthContext";
import { DataRoom, DataRoomDocument, Deck } from "../types";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import {
  useIsDataRoomSaved,
  useSaveDataRoomToLibraryMutation,
} from "../hooks/useDataRoomViewerQueries";

function DataRoomViewer() {
  const { handle, slug } = useParams<{ handle: string; slug: string }>();
  return <SharedRoom key={JSON.stringify([handle, slug])} handle={handle} slug={slug} />;
}

function SharedRoom({ handle, slug }: { handle?: string; slug?: string }) {
  const { session } = useAuth();
  const [room, setRoom] = useState<DataRoom | null>(null);
  const [documents, setDocuments] = useState<DataRoomDocument[]>([]);
  const [folderGroups, setFolderGroups] = useState<{ id: string; name: string }[]>([]);
  const [selectedDeck, setSelectedDeck] = useState<Deck | null>(null);
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [viewerEmail, setViewerEmail] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showSuccessToast, setShowSuccessToast] = useState(false);
  const [isNotesOpen, setIsNotesOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<"save" | "notes" | null>(null);
  const roomPasswordRef = useRef<string | undefined>(undefined);

  const { data: isSaved = false } = useIsDataRoomSaved(room?.id, session?.user?.id);
  const saveToLibraryMutation = useSaveDataRoomToLibraryMutation(session?.user?.id);

  // Fetches public data room details, enforces slugs, and checks expiry
  // Also validates if the current user is the owner to bypass the access gate
  const loadRoom = useCallback(async () => {
    if (!slug || !handle) {
      setError("Data room not found");
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const data = await dataRoomService.getDataRoomByHandleAndSlug(
        handle,
        slug,
      );
      if (!data) {
        setError("Data room not found");
        return;
      }

      // Check expiry
      if (data.expires_at && new Date(data.expires_at) < new Date()) {
        setError("LINK_EXPIRED");
        setRoom(data); // Keep room data for context
        return;
      }

      setRoom(data);

      // Check if current user is the owner
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const isOwner = session?.user?.id === data.user_id;

      let docsToSet: DataRoomDocument[] = [];
      let foldersToSet: { id: string; name: string }[] = [];

      if (isOwner) {
        const [ownerDocs, ownerFolders] = await Promise.all([
          dataRoomService.getDocuments(data.id, { signUrls: true }),
          dataRoomFolderService.listFolders(data.id),
        ]);
        docsToSet = ownerDocs;
        foldersToSet = ownerFolders.map((folder) => ({
          id: folder.id,
          name: folder.name,
        }));
        setIsUnlocked(true);
      } else if (!data.require_email && !data.require_password) {
        // Free public
        try {
          const payloadDocs = await dataRoomService.getDataRoomPayload(
            handle!,
            data.slug,
          );
          docsToSet = payloadDocs.map((deckObj: unknown, index: number) => {
            const deck = deckObj as Deck & {
              folder_id?: string | null;
              folder_name?: string | null;
            };
            return {
              id: deck.id,
              data_room_id: data.id,
              deck_id: deck.id,
              folder_id: deck.folder_id ?? null,
              folder_name: deck.folder_name ?? null,
              display_order: index,
              added_at: new Date().toISOString(),
              deck,
            } as DataRoomDocument;
          });
          foldersToSet = Array.from(
            new Map(
              docsToSet
                .filter((doc) => doc.folder_id)
                .map((doc) => [
                  doc.folder_id as string,
                  {
                    id: doc.folder_id as string,
                    name: doc.folder_name || "Folder",
                  },
                ]),
            ).values(),
          );
          setIsUnlocked(true);
        } catch {
          throw new Error("Failed to load documents payload.");
        }
      }

      setDocuments(docsToSet);
      setFolderGroups(foldersToSet);
      setSelectedDeck(getRoomDecksInBrowseOrder(buildDataRoomSidebarSections(docsToSet, foldersToSet))[0] ?? null);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to load data room.",
      );
      console.error("Error loading data room:", err);
    } finally {
      setLoading(false);
    }
  }, [slug, handle]);

  useEffect(() => {
    loadRoom();
  }, [loadRoom]);

  useEffect(() => {
    if (!session || !room) return;

    const pendingSaveId = localStorage.getItem("pending_save_data_room_id");
      if (pendingSaveId === room.id) {
        localStorage.removeItem("pending_save_data_room_id");
        if (!isSaved) {
          void saveToLibraryMutation
          .mutateAsync({
            dataRoomId: room.id,
            save: true,
            roomSnapshot: room,
            ownerHandle: handle,
          })
          .then(() => {
            setShowSuccessToast(true);
            setTimeout(() => setShowSuccessToast(false), 3000);
          })
          .catch((err: unknown) => {
            console.error("[DataRoomViewer] pending save failed", err);
            toast.error(
              err instanceof Error
                ? err.message
                : "Failed to save room. Please try again.",
            );
          });
      }
    }

    const pendingRoomAction = localStorage.getItem("pending_data_room_action");
    if (pendingRoomAction === "notes" && pendingAction === "notes") {
      localStorage.removeItem("pending_data_room_action");
      setIsNotesOpen(true);
      setPendingAction(null);
    }

    if (isSaved) {
      dataRoomLibraryService.updateLibraryLastViewed(room.id);
    }
  }, [session, room?.id, isSaved, saveToLibraryMutation, pendingAction, room, handle]);

  // Track view when a document is selected
  const viewedRoomId = room?.id;
  const viewedRoomWorkspaceId = room?.user_id;

  useEffect(() => {
    if (isUnlocked && viewedRoomId) {
      productAnalytics.capture("data_room_viewed", {
        workspace_id: viewedRoomWorkspaceId,
        source_surface: "room_viewer",
        room_id: viewedRoomId,
      });
    }
  }, [isUnlocked, viewedRoomId, viewedRoomWorkspaceId]);

  useEffect(() => {
    if (isUnlocked && selectedDeck && room) {
      analyticsService.trackDeckView(
        selectedDeck,
        {
          ...(viewerEmail ? { email_captured: viewerEmail } : {}),
          data_room_id: room.id,
          data_room_slug: room.slug,
          data_room_name: room.name,
        },
      );
    }
    // Only fire on deck ID change, isUnlocked state, or data room ID changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDeck?.id, isUnlocked, room?.id]);

  // Build a fake Deck object for AccessGate compatibility
  const roomAsDeck = room
    ? ({
        id: room.id,
        title: room.name,
        slug: room.slug,
        require_email: room.require_email,
        require_password: room.require_password,
        view_password: room.view_password,
      } as Deck)
    : null;

  const handleSave = useCallback(async () => {
    if (!room) return;
    if (!isSaved) productAnalytics.capture("library_save_clicked", { source_surface: "room_viewer", room_id: room.id, item_type: "room" });

    if (!session) {
      localStorage.setItem("pending_save_data_room_id", room.id);
      setPendingAction("save");
      setShowAuthModal(true);
      return;
    }

    const nextSaveState = !isSaved;

    try {
      await saveToLibraryMutation.mutateAsync({
        dataRoomId: room.id,
        save: nextSaveState,
        roomSnapshot: room,
        ownerHandle: handle,
      });

      if (nextSaveState) {
        setShowSuccessToast(true);
        setTimeout(() => setShowSuccessToast(false), 3000);
      }
    } catch (err: unknown) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to save room. Please try again.",
      );
    }
  }, [room, session, isSaved, saveToLibraryMutation, handle]);

  const handleNotes = useCallback(() => {
    if (!room) return;

    if (!session) {
      localStorage.setItem("pending_data_room_action", "notes");
      setPendingAction("notes");
      setShowAuthModal(true);
      return;
    }

    setIsNotesOpen(true);
  }, [room, session]);

  const requestSelectedDeckDownload = useCallback(async (requestId: string) => {
    if (!selectedDeck || !room || !handle) throw new Error("Deck not loaded");
    const download = await dataRoomService.requestDeckDownload(
      handle,
      room.slug,
      selectedDeck.id,
      roomPasswordRef.current,
      {
        requestId,
        visitorId: analyticsService.getVisitorId(),
        viewerEmail,
      },
    );
    productAnalytics.capture("document_downloaded", {
      workspace_id: room.user_id,
      source_surface: "room_viewer",
      deck_id: selectedDeck.id,
      room_id: room.id,
      event_id: `download:${requestId}`,
    });
    return download;
  }, [handle, room, selectedDeck, viewerEmail]);

  const sidebarSections = useMemo(
    () => buildDataRoomSidebarSections(documents, folderGroups),
    [documents, folderGroups],
  );

  return (
    <div className="fixed inset-0 bg-ui-canvas flex flex-col items-stretch overflow-hidden">
      <AnimatePresence mode="wait">
        {loading ? (
          <motion.div
            key="loading"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-ui-canvas"
          >
            <div className="relative">
              <div className="w-12 h-12 rounded-full border-2 border-ui-border" />
              <div className="absolute inset-0 w-12 h-12 rounded-full border-t-2 border-deckly-primary animate-spin" />
            </div>
            <p className="text-ui-muted text-xs font-semibold tracking-wider">
              Loading Room...
            </p>
          </motion.div>
        ) : error || !room ? (
          <motion.div
            key="error"
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            className="absolute inset-0 z-50 flex items-center justify-center p-6 bg-ui-canvas"
          >
            <div className="max-w-md w-full bg-ui-surface border border-ui-border rounded-lg p-10 text-center shadow-xl">
              <div className={cn(
                "w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-6",
                error === "LINK_EXPIRED" ? "bg-amber-500/10 text-ui-warning" : "bg-red-500/10 text-ui-destructive"
              )}>
                <AlertCircle size={32} />
              </div>
              <h2 className="text-xl font-bold text-ui-text mb-3">
                {error === "LINK_EXPIRED" ? "Link Expired" : "Access Restricted"}
              </h2>
              <p className="text-ui-muted text-sm leading-relaxed mb-8">
                {error === "LINK_EXPIRED" 
                  ? `The secure link for "${room?.name || 'this room'}" has reached its expiration date.` 
                  : (error || "The document you're looking for might have been moved or the link has expired.")
                }
              </p>
              {error === "LINK_EXPIRED" ? (
                <div className="space-y-3">
                  <div className="p-4 bg-amber-500/5 border border-amber-500/10 rounded-md text-xs text-ui-warning italic">
                    Contact the room administrator to request a new access link.
                  </div>
                  <Link 
                    to="/"
                    className="w-full px-6 py-3 bg-surface-lowest text-ui-text font-semibold rounded-md flex items-center justify-center gap-2 hover:bg-surface-low transition-colors border border-ui-border"
                  >
                    <ArrowLeft size={18} />
                    Exit Room
                  </Link>
                </div>
              ) : (
                <Link 
                  to="/"
                  className="w-full px-6 py-3 bg-ui-primary text-ui-primary-text font-semibold rounded-md flex items-center justify-center gap-2 hover:brightness-95 transition-colors"
                >
                  <ArrowLeft size={18} />
                  Return to Dashboard
                </Link>
              )}
            </div>
          </motion.div>
        ) : !isUnlocked && roomAsDeck && room ? (
          <AccessGate
            analyticsContext={{ source_surface: "room_viewer", room_id: room.id, workspace_id: room.user_id }}
            deck={roomAsDeck}
            onAccessGranted={async (email, password) => {
              try {
                const payloadDocs = await dataRoomService.getDataRoomPayload(
                  handle!,
                  room.slug,
                  password,
                );
                roomPasswordRef.current = password;
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const docsToSet = payloadDocs.map((deckObj: any, index: number) => {
                const deck = deckObj as Deck & {
                  folder_id?: string | null;
                  folder_name?: string | null;
                };
                return {
                  id: deck.id,
                  data_room_id: room.id,
                  deck_id: deck.id,
                  folder_id: deck.folder_id ?? null,
                  folder_name: deck.folder_name ?? null,
                  display_order: index,
                  added_at: new Date().toISOString(),
                  deck,
                } as DataRoomDocument;
                });
                const groups = Array.from(
                  new Map(
                    docsToSet
                      .filter((doc) => doc.folder_id)
                      .map((doc) => [
                        doc.folder_id as string,
                        {
                          id: doc.folder_id as string,
                          name: doc.folder_name || "Folder",
                        },
                      ]),
                  ).values(),
                );
                setFolderGroups(groups);
                
                setDocuments(docsToSet);
                setSelectedDeck(getRoomDecksInBrowseOrder(buildDataRoomSidebarSections(docsToSet, groups))[0] ?? null);

                setIsUnlocked(true);
                if (email) setViewerEmail(email);
                return true;
              } catch {
                setError("Failed to unlock data room payload.");
                return false;
              }
            }}
            onVerifyPassword={(pass) =>
              dataRoomService.checkDataRoomPassword(handle!, room.slug, pass)
            }
          />
        ) : room ? (
          <motion.div
            key="viewer"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="relative flex min-h-0 flex-1 items-stretch"
          >
            <DataRoomDocumentViewer
              key={room.id}
              roomId={room.id}
              roomAccess={handle && session?.user?.id !== room.user_id
                ? { handle, slug: room.slug, password: roomPasswordRef.current, email: viewerEmail }
                : undefined}
              roomName={room.name}
              roomIconUrl={room.icon_url}
              sections={sidebarSections}
              selectedDeck={selectedDeck}
              onSelectDeck={setSelectedDeck}
              viewerEmail={viewerEmail}
              navigationPaused={isNotesOpen}
            >
              <Link to="/" className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors hover:bg-ui-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ui-focus sm:px-3 text-ui-muted hover:text-ui-text">
                <ArrowLeft size={16} aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">Exit Room</span>
              </Link>

              <button
                onClick={handleSave}
                disabled={saveToLibraryMutation.isPending}
                className={`
                  inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors hover:bg-ui-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ui-focus sm:px-3
                  ${
                    isSaved
                      ? "bg-ui-primary/10 text-ui-primary"
                      : "text-ui-muted hover:text-ui-text"
                  }
                `}
              >
                {isSaved ? <BookmarkCheck size={16} /> : <Bookmark size={16} />}
                <span className="sr-only sm:not-sr-only">
                  {saveToLibraryMutation.isPending
                    ? "Saving..."
                    : isSaved
                      ? "Saved"
                      : "Save"}
                </span>
              </button>

              <button
                onClick={handleNotes}
                className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors hover:bg-ui-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ui-focus sm:px-3 text-ui-muted hover:text-ui-text"
              >
                <MessageSquareText size={16} />
                <span className="sr-only sm:not-sr-only">Notes</span>
              </button>

              {selectedDeck?.allow_download && (
                <div>
                  <DeckDownloadButton
                    className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors hover:bg-ui-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ui-focus sm:px-3 border-0 bg-transparent text-ui-muted hover:text-ui-text [&>span]:sr-only sm:[&>span]:not-sr-only"
                    analyticsContext={{ source_surface: "room_viewer", workspace_id: room.user_id, room_id: room.id, deck_id: selectedDeck.id, file_type: selectedDeck.file_type }}
                    onRequestDownload={requestSelectedDeckDownload}
                  />
                </div>
              )}
            </DataRoomDocumentViewer>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <AuthModal
        isOpen={showAuthModal}
        onClose={() => setShowAuthModal(false)}
        message="Sign up to save rooms or keep private room notes."
        redirectTo={window.location.href}
      />

      {room && (
        <RoomNotesSidebar
          isOpen={isNotesOpen}
          onClose={() => setIsNotesOpen(false)}
          dataRoomId={room.id}
          onRequireAuth={() => {
            setIsNotesOpen(false);
            localStorage.setItem("pending_data_room_action", "notes");
            setPendingAction("notes");
            setShowAuthModal(true);
          }}
        />
      )}

      <AnimatePresence>
        {showSuccessToast && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="fixed bottom-12 left-1/2 -translate-x-1/2 z-[var(--ui-layer-viewer)] flex items-center gap-3 px-5 py-3 bg-ui-surface border border-ui-border text-ui-text rounded-lg shadow-2xl"
          >
            <div className="w-6 h-6 bg-ui-primary/10 border border-ui-primary/20 rounded-full flex items-center justify-center text-ui-primary">
              <Check size={14} strokeWidth={3} />
            </div>
            <span className="text-sm font-medium">Saved</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default DataRoomViewer;
