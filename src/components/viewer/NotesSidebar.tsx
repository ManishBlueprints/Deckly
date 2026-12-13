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

export function NotesSidebar(props: NotesSidebarProps) {
  const { session } = useAuth();
  const userId = session?.user?.id;
  return <DocumentNotes key={JSON.stringify([props.deckId, userId])} {...props} userId={userId} />;
}

function DocumentNotes({ deckId, userId, ...dialog }: NotesSidebarProps & { userId?: string }) {
  const note = useInvestorNotes(deckId, userId);
  const save = useSaveNoteMutation(userId, deckId);
  return (
    <PrivateNotesDialog
      {...dialog}
      scope="document"
      hasSession={!!userId}
      initialNote={note.data}
      isInitialLoading={note.isLoading}
      isSaving={save.isPending}
      saveFailed={save.isError}
      saveNote={(content, onSuccess, verifyAccount) => save.mutate({ content, verifyAccount }, { onSuccess })}
      onBeginEdit={() => {
        if (userId) productAnalytics.capture("note_edit_started", {
          source_surface: "deck_viewer", item_type: "deck", deck_id: deckId, workspace_id: userId,
        });
      }}
    />
  );
}
