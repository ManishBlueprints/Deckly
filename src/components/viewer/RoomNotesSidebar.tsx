import { useAuth } from "../../contexts/AuthContext";
import { useDataRoomNotes, useSaveDataRoomNoteMutation } from "../../hooks/useDataRoomViewerQueries";
import { productAnalytics } from "../../services/productAnalytics";
import { PrivateNotesDialog } from "./PrivateNotesDialog";

interface RoomNotesSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  dataRoomId: string;
  onRequireAuth: () => void;
}

export function RoomNotesSidebar({ dataRoomId, ...dialog }: RoomNotesSidebarProps) {
  const { session } = useAuth();
  const userId = session?.user?.id;
  const note = useDataRoomNotes(dataRoomId, userId);
  const save = useSaveDataRoomNoteMutation(userId, dataRoomId);
  return (
    <PrivateNotesDialog
      {...dialog}
      key={JSON.stringify([dataRoomId, userId])}
      scope="room"
      hasSession={!!userId}
      initialNote={note.data}
      isInitialLoading={note.isLoading}
      isSaving={save.isPending}
      saveFailed={save.isError}
      saveNote={(content, onSuccess) => save.mutate({ content }, { onSuccess })}
      onBeginEdit={() => {
        if (userId) productAnalytics.capture("note_edit_started", {
          source_surface: "room_viewer", item_type: "room", room_id: dataRoomId, workspace_id: userId,
        });
      }}
    />
  );
}
