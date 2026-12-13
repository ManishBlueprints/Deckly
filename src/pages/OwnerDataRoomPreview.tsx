import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import {
  AlertCircle,
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  Check,
  MessageSquareText,
} from "lucide-react";
import { AuthModal } from "../components/auth/AuthModal";
import { RoomNotesSidebar } from "../components/viewer/RoomNotesSidebar";
import { DataRoomDocumentViewer } from "../components/viewer/DataRoomDocumentViewer";
import { buildDataRoomSidebarSections, getRoomDecksInBrowseOrder } from "../components/viewer/dataRoomSidebarUtils";
import { dataRoomService } from "../services/dataRoomService";
import { dataRoomFolderService } from "../services/dataRoomFolderService";
import { dataRoomLibraryService } from "../services/dataRoomLibraryService";
import { useAuth } from "../contexts/AuthContext";
import { DataRoom, DataRoomDocument, DataRoomFolderWithTags, Deck } from "../types";
import {
  useIsDataRoomSaved,
  useSaveDataRoomToLibraryMutation,
} from "../hooks/useDataRoomViewerQueries";

function OwnerDataRoomPreview() {
  const { roomId } = useParams<{ roomId: string }>();
  return <OwnedRoomPreview key={roomId} roomId={roomId} />;
}

function OwnedRoomPreview({ roomId }: { roomId?: string }) {
  const { session } = useAuth();
  const [room, setRoom] = useState<DataRoom | null>(null);
  const [documents, setDocuments] = useState<DataRoomDocument[]>([]);
  const [folders, setFolders] = useState<DataRoomFolderWithTags[]>([]);
  const [selectedDeck, setSelectedDeck] = useState<Deck | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showSuccessToast, setShowSuccessToast] = useState(false);
  const [isNotesOpen, setIsNotesOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<"save" | "notes" | null>(null);

  const { data: isSaved = false } = useIsDataRoomSaved(room?.id, session?.user?.id);
  const saveToLibraryMutation = useSaveDataRoomToLibraryMutation(session?.user?.id);

  useEffect(() => {
    let isMounted = true;

    async function loadRoom() {
      if (!roomId) {
        if (isMounted) setLoading(false);
        return;
      }

      try {
        if (isMounted) {
          setLoading(true);
          setError(null);
        }
        const roomData = await dataRoomService.getDataRoomById(
          roomId,
          session?.user?.id,
        );
        if (!roomData) {
          if (isMounted) setError("Data room not found.");
          return;
        }

        const [docs, roomFolders] = await Promise.all([
          dataRoomService.getDocuments(roomId, { signUrls: true }),
          dataRoomFolderService.listFolders(roomId),
        ]);
        if (!isMounted) return;

        setRoom(roomData);
        setDocuments(docs);
        setFolders(roomFolders);
        setSelectedDeck(getRoomDecksInBrowseOrder(buildDataRoomSidebarSections(docs, roomFolders))[0] ?? null);
      } catch (err: unknown) {
        if (isMounted) {
          setError(err instanceof Error ? err.message : "Failed to load preview.");
        }
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    loadRoom();
    return () => {
      isMounted = false;
    };
  }, [roomId, session?.user?.id]);

  useEffect(() => {
    if (!session || !room) return;

    const pendingSaveId = localStorage.getItem("pending_save_data_room_id");
    if (pendingSaveId === room.id) {
      localStorage.removeItem("pending_save_data_room_id");
      if (!isSaved) {
        void saveToLibraryMutation
          .mutateAsync({ dataRoomId: room.id, save: true, roomSnapshot: room })
          .then(() => {
            setShowSuccessToast(true);
            setTimeout(() => setShowSuccessToast(false), 3000);
          })
          .catch((err: unknown) => {
            console.error("[OwnerDataRoomPreview] pending save failed", err);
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
  }, [session, room?.id, isSaved, saveToLibraryMutation, pendingAction, room]);

  const sidebarSections = useMemo(
    () => buildDataRoomSidebarSections(documents, folders),
    [documents, folders],
  );

  const handleSave = async () => {
    if (!room) return;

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
      });
      if (nextSaveState) {
        setShowSuccessToast(true);
        setTimeout(() => setShowSuccessToast(false), 3000);
      }
    } catch {
      toast.error("Unable to update the saved room. Please try again.");
    }
  };

  const handleNotes = () => {
    if (!room) return;

    if (!session) {
      localStorage.setItem("pending_data_room_action", "notes");
      setPendingAction("notes");
      setShowAuthModal(true);
      return;
    }

    setIsNotesOpen(true);
  };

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
              Loading Private Room Preview...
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
              <div className="w-16 h-16 bg-red-500/10 rounded-full flex items-center justify-center text-ui-destructive mx-auto mb-6">
                <AlertCircle size={32} />
              </div>
              <h2 className="text-xl font-bold text-ui-text mb-3">
                Preview Unavailable
              </h2>
              <p className="text-ui-muted text-sm leading-relaxed mb-8">
                {error || "This room preview could not be loaded."}
              </p>
              <Link to="/rooms">
                <button className="w-full px-6 py-3 bg-ui-primary text-ui-primary-text font-semibold rounded-md flex items-center justify-center gap-2 hover:brightness-95 transition-colors">
                  <ArrowLeft size={18} />
                  Return to Rooms
                </button>
              </Link>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="viewer"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="relative flex min-h-0 flex-1 items-stretch"
          >
            <DataRoomDocumentViewer
              key={room.id}
              roomId={room.id}
              roomName={room.name}
              roomIconUrl={room.icon_url}
              sections={sidebarSections}
              selectedDeck={selectedDeck}
              onSelectDeck={setSelectedDeck}
              isOwner
              navigationPaused={isNotesOpen}
            >
              <Link to="/rooms" className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors hover:bg-ui-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ui-focus sm:px-3 text-ui-muted hover:text-ui-text">
                <ArrowLeft size={16} aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">Back to Rooms</span>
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
            </DataRoomDocumentViewer>
          </motion.div>
        )}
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

export default OwnerDataRoomPreview;
