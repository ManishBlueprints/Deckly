import { useAuth } from "../contexts/AuthContext";
import { useProductMilestone } from "../hooks/useProductMilestone";
import { WorkspaceShell } from "../components/layout/WorkspaceShell";
import { SavedLibraryView } from "../components/saved-decks/SavedDecksView";

function SavedLibrary() {
  const { profile } = useAuth();
  useProductMilestone("library_viewed", profile?.id, Boolean(profile), { source_surface: "saved_library", workspace_id: profile?.id, plan: profile?.tier });
  return (
    <WorkspaceShell title="Saved Library" primaryAction={{ label: "New room", href: "/rooms/new" }}>
      <SavedLibraryView />
    </WorkspaceShell>
  );
}

export default SavedLibrary;
