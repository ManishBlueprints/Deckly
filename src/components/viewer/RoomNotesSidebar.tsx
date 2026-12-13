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

export function RoomNotesSidebar(props: RoomNotesSidebarProps) {
  const { session } = useAuth();
  const userId = session?.user?.id;
  return <RoomNotes key={JSON.stringify([props.dataRoomId, userId])} {...props} userId={userId} />;
}

function RoomNotes({ dataRoomId, userId, ...dialog }: RoomNotesSidebarProps & { userId?: string }) {
  const note = useDataRoomNotes(dataRoomId, userId);
  const save = useSaveDataRoomNoteMutation(userId, dataRoomId);
  return (
    <PrivateNotesDialog
      {...dialog}
      scope="room"
      hasSession={!!userId}
      initialNote={note.data}
      isInitialLoading={note.isLoading}
      isSaving={save.isPending}
      saveFailed={save.isError}
      saveNote={(content, onSuccess, verifyAccount) => save.mutate({ content, verifyAccount }, { onSuccess })}
      onBeginEdit={() => {
        if (userId) productAnalytics.capture("note_edit_started", {
          source_surface: "room_viewer", item_type: "room", room_id: dataRoomId, workspace_id: userId,
        });
      }}
    />
  );
}
