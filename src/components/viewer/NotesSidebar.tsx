import { useAuth } from "../../contexts/AuthContext";
import { useInvestorNotes, useSaveNoteMutation } from "../../hooks/useViewerQueries";
import { productAnalytics } from "../../services/productAnalytics";
import { PrivateNotesDialog } from "./PrivateNotesDialog";

interface NotesSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  deckId: string;
  onRequireAuth: () => void;
}

export function NotesSidebar({ deckId, ...dialog }: NotesSidebarProps) {
  const { session } = useAuth();
  const userId = session?.user?.id;
  const note = useInvestorNotes(deckId, userId);
  const save = useSaveNoteMutation(userId, deckId);
  return (
    <PrivateNotesDialog
      {...dialog}
      key={JSON.stringify([deckId, userId])}
      scope="document"
      hasSession={!!userId}
      initialNote={note.data}
      isInitialLoading={note.isLoading}
      isSaving={save.isPending}
      saveFailed={save.isError}
      saveNote={(content, onSuccess) => save.mutate({ content }, { onSuccess })}
      onBeginEdit={() => {
        if (userId) productAnalytics.capture("note_edit_started", {
          source_surface: "deck_viewer", item_type: "deck", deck_id: deckId, workspace_id: userId,
        });
      }}
    />
  );
}
