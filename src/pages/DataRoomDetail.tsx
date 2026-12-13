import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { toast } from "sonner";
import { useParams, useNavigate } from "react-router-dom";
import { FileText, FolderInput, Loader2, Plus } from "lucide-react";
import { WorkspaceShell } from "../components/layout/WorkspaceShell";
import { DocumentPicker } from "../components/dashboard/DocumentPicker";
import { DataRoom, DataRoomDocument, DataRoomDownloadAnalytics } from "../types";
import { dataRoomService } from "../services/dataRoomService";
import { RoomDocumentList } from "../components/dashboard/RoomDocumentList";
import { useAuth } from "../contexts/AuthContext";
import { useQueryClient } from "@tanstack/react-query";
import { VisitorSignal } from "../services/interestSignalService";
import { getDataRoomPreviewPath, getDataRoomShareUrl } from "../utils/url";
import { useDataRoomFolders } from "../hooks/useDataRoomFolders";
import { DataRoomFolderModal } from "../components/data-room/DataRoomFolderModal";
import { DataRoomTagsModal } from "../components/data-room/DataRoomTagsModal";
import { FolderColorKey } from "../constants/folderColors";
import { DataRoomFolderWithTags, DataRoomTag } from "../types";
import { DataRoomDetailHeader } from "../components/data-room/detail/DataRoomDetailHeader";
import { DataRoomDetailTabs, DataRoomDetailTab } from "../components/data-room/detail/DataRoomDetailTabs";
import { DataRoomContentToolbar } from "../components/data-room/detail/DataRoomContentToolbar";
import { DataRoomContentActionButton } from "../components/data-room/detail/DataRoomContentToolbar";
import { DataRoomFolderStrip } from "../components/data-room/detail/DataRoomFolderStrip";
import { DataRoomAnalyticsPanel } from "../components/data-room/detail/DataRoomAnalyticsPanel";
import { DataRoomSettingsPanel } from "../components/data-room/detail/DataRoomSettingsPanel";
import { MetadataSearchMenu } from "../components/search/MetadataSearchMenu";
import { useMetadataSearchState } from "../hooks/useMetadataSearchState";
import {
  filterDataRoomDocuments,
  type DataRoomDocumentSearchResult,
} from "../utils/metadataSearchAdapters";
import { reorderDataRoomDocuments } from "../utils/dataRoomOrdering";
import { analyticsService } from "../services/analyticsService";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";

const DOWNLOADERS_PAGE_SIZE = 100;

/* ───────── main page ───────── */
function DataRoomDetail() {
  const { roomId } = useParams<{ roomId: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();
  const queryClient = useQueryClient();
  const {
    folders,
    tags,
    isLoading: foldersLoading,
    actions: folderActions,
  } = useDataRoomFolders(roomId);

  const [room, setRoom] = useState<DataRoom | null>(null);
  const [documents, setDocuments] = useState<DataRoomDocument[]>([]);
  const [analytics, setAnalytics] = useState<{
    totalVisitors: number;
    perDeck: { deckId: string; title: string; visitors: number }[];
  }>({ totalVisitors: 0, perDeck: [] });
  const [roomLocations, setRoomLocations] = useState<{
    countries: { name: string; count: number; code: string }[];
    cities: { name: string; count: number; country: string }[];
  }>({ countries: [], cities: [] });
  const [roomDocumentStats, setRoomDocumentStats] = useState<{
    deckId: string;
    title: string;
    totalViews: number;
    totalTimeSeconds: number;
    uniqueVisitors: number;
  }[]>([]);
  const [downloadAnalytics, setDownloadAnalytics] = useState<DataRoomDownloadAnalytics>({
    total_downloads: 0,
    unique_downloaders: 0,
    documents: [],
    downloaders: [],
  });
  const [downloadAnalyticsLoading, setDownloadAnalyticsLoading] = useState(true);
  const [isLoadingMoreDownloaders, setIsLoadingMoreDownloaders] = useState(false);

  const [analyticsReady, setAnalyticsReady] = useState(false);
  const [analyticsFailed, setAnalyticsFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [analyticsLoading, setAnalyticsLoading] = useState(true);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [tagModalOpen, setTagModalOpen] = useState(false);
  const [editingFolder, setEditingFolder] =
    useState<DataRoomFolderWithTags | null>(null);
  const [deletingFolder, setDeletingFolder] =
    useState<DataRoomFolderWithTags | null>(null);
  const [isFolderDeletePending, setIsFolderDeletePending] = useState(false);
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<DataRoomDetailTab>("content");
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [selectedTagId, setSelectedTagId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [isUpdatingShareState, setIsUpdatingShareState] = useState(false);
  const search = useMetadataSearchState("data_room");

  const [roomSignals, setRoomSignals] = useState<VisitorSignal[]>([]);
  const [visitorCursor, setVisitorCursor] = useState<string | null>(null);
  const [loadingVisitors, setLoadingVisitors] = useState(false);
  const [signalsLoading, setSignalsLoading] = useState(true);
  const loadAllRequestIdRef = useRef(0);

  const folderDocumentCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const doc of documents) {
      if (!doc.folder_id) continue;
      counts.set(doc.folder_id, (counts.get(doc.folder_id) || 0) + 1);
    }
    return counts;
  }, [documents]);

  const folderLookup = useMemo(
    () => new Map(folders.map((folder) => [folder.id, folder])),
    [folders],
  );

  const visibleDocumentResults = useMemo(() => {
    return filterDataRoomDocuments(
      documents,
      search.filter,
      activeFolderId,
      selectedTagId,
    );
  }, [activeFolderId, documents, search.filter, selectedTagId]);

  const visibleDocuments = useMemo(
    () => visibleDocumentResults.map((result) => result.document),
    [visibleDocumentResults],
  );

  const documentMatchInfo = useMemo(
    () =>
      visibleDocumentResults.reduce<Record<string, DataRoomDocumentSearchResult>>(
        (acc, result) => {
          acc[result.document.id] = result;
          return acc;
        },
        {},
      ),
    [visibleDocumentResults],
  );

  useEffect(() => {
    if (selectedTagId && !tags.some((tag) => tag.id === selectedTagId)) {
      setSelectedTagId(null);
    }
  }, [selectedTagId, tags]);

  const workspaceHandle = profile?.handle;
  const shareUrlLabel = workspaceHandle
    ? `/${workspaceHandle}/room/${room?.slug ?? ""}`
    : "Set handle in profile to share";

  /* ── load data ── */
  // useCallback is used here to memoize the loading of room data, documents, and analytics
  // This prevents unnecessary re-fetching when the component re-renders
  const loadMoreVisitors = async () => {
    if (!roomId || !visitorCursor || loadingVisitors) return;
    const requestId = loadAllRequestIdRef.current;
    setLoadingVisitors(true);
    try {
      const page = await analyticsService.getDataRoomAnalyticsBundle(roomId, visitorCursor);
      if (requestId !== loadAllRequestIdRef.current) return;
      setRoomSignals(previous => [...previous, ...page.visitorSignals]);
      setVisitorCursor(page.nextVisitorCursor);
    } catch {
      if (requestId === loadAllRequestIdRef.current) toast.error("Could not load more viewers. Try again.");
    } finally {
      if (requestId === loadAllRequestIdRef.current) setLoadingVisitors(false);
    }
  };

  const loadAll = useCallback(async () => {
    if (!roomId) return;
    const requestId = loadAllRequestIdRef.current + 1;
    loadAllRequestIdRef.current = requestId;
    setLoading(true);
    setAnalyticsLoading(true);
    setDownloadAnalyticsLoading(true);
    try {
      const [roomData, docs] = await Promise.all([
        dataRoomService.getDataRoomById(roomId),
        dataRoomService.getDocuments(roomId, { signThumbnails: true }),
      ]);
      if (requestId !== loadAllRequestIdRef.current) return;
      if (!roomData) {
        navigate("/rooms");
        return;
      }
      setRoom(roomData);
      setDocuments(docs);
      setLoading(false);

      setVisitorCursor(null);
      setLoadingVisitors(false);
      setSignalsLoading(true);
      setAnalyticsReady(false);
      setAnalyticsFailed(false);

      void analyticsService
        .getDataRoomAnalyticsBundle(roomId)
        .then((bundle) => {
          if (requestId !== loadAllRequestIdRef.current) return;
          setAnalyticsReady(true);
          setAnalytics(bundle.analytics);
          setRoomLocations(bundle.locations);
          setRoomDocumentStats(bundle.documentStats);
          setRoomSignals(bundle.visitorSignals);
          setVisitorCursor(bundle.nextVisitorCursor);
        })
        .catch((err: unknown) => {
          if (requestId !== loadAllRequestIdRef.current) return;
          setAnalyticsFailed(true);
          console.error("Failed to load room analytics bundle", err);
          setAnalytics({ totalVisitors: 0, perDeck: [] });
          setRoomLocations({ countries: [], cities: [] });
          setRoomDocumentStats([]);
          setRoomSignals([]);
        })
        .finally(() => {
          if (requestId !== loadAllRequestIdRef.current) return;
          setAnalyticsLoading(false);
          setSignalsLoading(false);
        });

      void analyticsService
        .getDataRoomDownloadAnalytics(roomId)
        .then((downloadData) => {
          if (requestId !== loadAllRequestIdRef.current) return;
          setDownloadAnalytics(downloadData);
        })
        .catch((err: unknown) => {
          if (requestId !== loadAllRequestIdRef.current) return;
          console.error("Failed to load room download analytics", err);
          setDownloadAnalytics({ total_downloads: 0, unique_downloaders: 0, documents: [], downloaders: [] });
        })
        .finally(() => {
          if (requestId !== loadAllRequestIdRef.current) return;
          setDownloadAnalyticsLoading(false);
        });

    } catch (err) {
      if (requestId !== loadAllRequestIdRef.current) return;
      console.error("Failed to load room", err);
      setLoading(false);
      setAnalyticsLoading(false);
      setDownloadAnalyticsLoading(false);
    }
  }, [roomId, navigate]);

  const totalRoomViews = useMemo(
    () => roomDocumentStats.reduce((acc, doc) => acc + doc.totalViews, 0),
    [roomDocumentStats],
  );
  const totalRoomTimeSeconds = useMemo(
    () => roomDocumentStats.reduce((acc, doc) => acc + doc.totalTimeSeconds, 0),
    [roomDocumentStats],
  );

  useEffect(() => {
    loadAll();
    return () => {
      loadAllRequestIdRef.current += 1;
    };
  }, [loadAll]);

  /* ── actions ── */
  const handleCopyLink = async () => {
    if (!room) return;
    if (!profile?.handle) {
      alert("Please set a handle in your profile settings before sharing.");
      return;
    }
    try {
      setIsUpdatingShareState(true);
      let currentRoom = room;

      // Only publish if not already public
      if (!currentRoom.is_public) {
        currentRoom = await dataRoomService.publishDataRoom(room.id);
        setRoom(currentRoom);
      }

      const url = getDataRoomShareUrl(profile.handle, currentRoom.slug);
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Failed to activate public link", err);
      toast.error(
        err instanceof Error
          ? `Failed to copy link: ${err.message}`
          : "Failed to activate public link. Please try again."
      );
    } finally {
      setIsUpdatingShareState(false);
    }
  };

  const handleMakePrivate = async () => {
    if (!room) return;

    try {
      setIsUpdatingShareState(true);
      const updated = await dataRoomService.unpublishDataRoom(room.id);
      setRoom(updated);
    } catch (err) {
      console.error("Failed to disable public link", err);
      toast.error(
        err instanceof Error
          ? `Failed to disable public link: ${err.message}`
          : "Failed to disable public link. Please try again."
      );
    } finally {
      setIsUpdatingShareState(false);
    }
  };

  const handleAddDocuments = async (deckIds: string[]) => {
    if (!roomId) return;
    await dataRoomService.addDocuments(roomId, deckIds);
    queryClient.invalidateQueries({ queryKey: ["data-rooms"] });
    loadAll();
  };

  const handleSaveFolder = useCallback(
    async (input: { name: string; color: string; tagIds: string[] }) => {
      if (!roomId) return;
      if (editingFolder) {
        await folderActions.updateFolder(
          editingFolder.id,
          input.name,
          input.color,
          input.tagIds,
        );
      } else {
        await folderActions.createFolder(input.name, input.color, input.tagIds);
      }
      setEditingFolder(null);
      setFolderModalOpen(false);
      toast.success(editingFolder ? "Folder updated" : "Folder created");
    },
    [editingFolder, folderActions, roomId],
  );

  const handleDeleteFolder = useCallback(async () => {
    if (!deletingFolder) return;
    setIsFolderDeletePending(true);
    try {
      await folderActions.deleteFolder(deletingFolder.id);
      setDeletingFolder(null);
      await loadAll();
      toast.success("Folder deleted");
    } catch (err) {
      console.error("Failed to delete folder", err);
      toast.error("Failed to delete folder");
    } finally {
      setIsFolderDeletePending(false);
    }
  }, [deletingFolder, folderActions, loadAll]);

  const handleUpdateFolderTags = useCallback(
    async (folder: DataRoomFolderWithTags, tagIds: string[]) => {
      await folderActions.updateFolder(
        folder.id,
        folder.name,
        folder.color,
        tagIds,
      );
    },
    [folderActions],
  );

  const handleCreateTag = async (name: string, color?: string) => {
    if (!roomId) throw new Error("Room not found");
    return folderActions.createTag(name, color);
  };

  const handleUpdateTag = async (
    tagId: string,
    name: string,
    color?: string,
  ) => folderActions.updateTag(tagId, name, color);

  const handleDeleteTag = async (tagId: string) => {
    await folderActions.deleteTag(tagId);
    await loadAll();
    queryClient.invalidateQueries({ queryKey: ["data-rooms"] });
    toast.success("Tag deleted");
  };

  const handleRemoveDocument = async (deckId: string) => {
    if (!roomId) return;
    await dataRoomService.removeDocument(roomId, deckId);
    queryClient.invalidateQueries({ queryKey: ["data-rooms"] });
    setDocuments((prev) => prev.filter((d) => d.deck_id !== deckId));
    setAnalytics((prev) => ({
      ...prev,
      perDeck: prev.perDeck.filter((p) => p.deckId !== deckId),
    }));
  };

  const handleMoveDocumentToFolder = useCallback(
    async (documentId: string, folderId: string | null) => {
      if (!roomId) return;

      if (folderId && !folderLookup.has(folderId)) {
        toast.error("Selected folder is no longer available.");
        return;
      }

      const previousDocuments = documents;
      setDocuments((prev) =>
        prev.map((doc) =>
          doc.id === documentId ? { ...doc, folder_id: folderId } : doc,
        ),
      );

      try {
        await folderActions.moveDocumentToFolder(documentId, folderId);
        queryClient.invalidateQueries({ queryKey: ["data-rooms"] });
      } catch (err) {
        setDocuments(previousDocuments);
        console.error("Failed to move document to folder", err);
        toast.error(
          err instanceof Error ? err.message : "Failed to move document.",
        );
      }
    },
    [documents, folderActions, folderLookup, queryClient, roomId],
  );

  const handleUpdateDocumentTags = useCallback(
    async (documentId: string, tagIds: string[]) => {
      const previousDocuments = documents;
      const selectedTags = tags.filter((tag) => tagIds.includes(tag.id));

      setDocuments((prev) =>
        prev.map((doc) =>
          doc.id === documentId ? { ...doc, tags: selectedTags } : doc,
        ),
      );

      try {
        await folderActions.setDocumentTags(documentId, tagIds);
        await loadAll();
      } catch (err) {
        setDocuments(previousDocuments);
        console.error("Failed to update document tags", err);
        toast.error(
          err instanceof Error ? err.message : "Failed to update tags.",
        );
      }
    },
    [documents, folderActions, loadAll, tags],
  );

  const handleReorderDocuments = async (orderedDeckIds: string[]) => {
    if (!roomId) return;
    if (search.isActive || selectedTagId !== null) {
      toast.info(
        search.isActive && selectedTagId !== null
          ? "Clear search and tag filters to reorder documents"
          : search.isActive
            ? "Clear search to reorder documents"
            : "Clear tag filter to reorder documents",
      );
      return;
    }
    const nextDocuments = reorderDataRoomDocuments(documents, orderedDeckIds);
    setDocuments(nextDocuments);
    await dataRoomService.reorderDocuments(
      roomId,
      nextDocuments.map((doc) => doc.deck_id),
    );
    queryClient.invalidateQueries({ queryKey: ["data-rooms"] });
  };

  const handleDeleteRoom = async () => {
    if (!roomId) return;
    setDeleting(true);
    try {
      await dataRoomService.deleteDataRoom(roomId);
      queryClient.invalidateQueries({ queryKey: ["data-rooms"] });
      queryClient.invalidateQueries({
        queryKey: ["user-total-stats", profile?.id],
      });
      navigate("/rooms");
    } catch (err) {
      console.error("Failed to delete room", err);
      setConfirmDelete(false);
      setDeleting(false);
    }
  };

  const handleLoadMoreDownloaders = useCallback(async () => {
    if (
      !roomId ||
      isLoadingMoreDownloaders ||
      !downloadAnalytics.downloaders_truncated
    ) return;

    const requestId = loadAllRequestIdRef.current;
    setIsLoadingMoreDownloaders(true);
    try {
      const nextPage = await analyticsService.getDataRoomDownloadAnalytics(roomId, {
        limit: DOWNLOADERS_PAGE_SIZE,
        offset: downloadAnalytics.downloaders.length,
      });
      if (requestId !== loadAllRequestIdRef.current) return;
      setDownloadAnalytics((current) => {
        const seenVisitorIds = new Set(
          current.downloaders.map((downloader) => downloader.visitor_id),
        );
        const additionalDownloaders = nextPage.downloaders.filter(
          (downloader) => !seenVisitorIds.has(downloader.visitor_id),
        );

        return {
          ...nextPage,
          downloaders: [...current.downloaders, ...additionalDownloaders],
        };
      });
    } catch (error) {
      if (requestId !== loadAllRequestIdRef.current) return;
      console.error("Failed to load more room downloaders", error);
      toast.error("Failed to load more downloaders.");
    } finally {
      setIsLoadingMoreDownloaders(false);
    }
  }, [downloadAnalytics.downloaders.length, downloadAnalytics.downloaders_truncated, isLoadingMoreDownloaders, roomId]);

  /* ── loading state ── */
  if (loading) {
    return (
      <WorkspaceShell title="Data Rooms">
        <div className="flex items-center justify-center py-32">
          <Loader2 size={28} className="text-deckly-primary animate-spin" />
        </div>
      </WorkspaceShell>
    );
  }

  if (!room) return null;

  return (
    <WorkspaceShell title="Data Rooms">
      <div className="space-y-4 px-4 pb-28 sm:px-6 md:space-y-6 md:pb-12 lg:px-8">
        <DataRoomDetailHeader
          room={room}
          isPublic={!!room.is_public}
          copied={copied}
          isUpdatingShareState={isUpdatingShareState}
          onCopyLink={() => void handleCopyLink()}
          onOpenPreview={() =>
            window.open(
              getDataRoomPreviewPath(room.id),
              "_blank",
              "noopener,noreferrer",
            )
          }
        />

        <DataRoomDetailTabs activeTab={activeTab} onChange={setActiveTab} />

        {activeTab === "content" && (
          <DataRoomContentSection
            folders={folders}
            tags={tags}
            foldersLoading={foldersLoading}
            folderDocumentCounts={folderDocumentCounts}
            activeFolderId={activeFolderId}
            onSelectFolder={setActiveFolderId}
            onNewDeck={() => navigate(`/upload?returnToRoom=${roomId}`)}
            onAddExisting={() => setPickerOpen(true)}
            onNewFolder={() => {
              setEditingFolder(null);
              setFolderModalOpen(true);
            }}
            onEditFolder={(nextFolder) => {
              setEditingFolder(nextFolder);
              setFolderModalOpen(true);
            }}
            onUpdateFolderTags={handleUpdateFolderTags}
            onDeleteFolder={(nextFolder) => setDeletingFolder(nextFolder)}
            onEditTags={() => setTagModalOpen(true)}
            search={search}
            selectedTagId={selectedTagId}
            onSelectedTagChange={setSelectedTagId}
            documents={documents}
            visibleDocuments={visibleDocuments}
            documentMatchInfo={documentMatchInfo}
            onRemoveDocument={handleRemoveDocument}
            onReorderDocuments={handleReorderDocuments}
            onUpdateDocumentTags={handleUpdateDocumentTags}
            onMoveDocumentToFolder={handleMoveDocumentToFolder}
            onViewAnalytics={(deckId) => navigate(`/analytics/${deckId}`)}
            onEditDeck={(deckId) => navigate(`/edit/${deckId}`)}
          />
        )}

        {activeTab === "analytics" && (
          <DataRoomAnalyticsPanel
            analyticsContext={{ source_surface: "creator_analytics", workspace_id: room.user_id, plan: profile?.tier, room_id: room.id }}
            analyticsReady={analyticsReady}
            analyticsFailed={analyticsFailed}
            totalVisitors={analytics.totalVisitors}
            totalViews={totalRoomViews}
            totalTimeSeconds={totalRoomTimeSeconds}
            roomLocations={roomLocations}
            roomDocumentStats={roomDocumentStats}
            downloadAnalytics={downloadAnalytics}
            downloadLoading={downloadAnalyticsLoading}
            isLoadingMoreDownloaders={isLoadingMoreDownloaders}
            onLoadMoreDownloaders={() => void handleLoadMoreDownloaders()}
            signalsLoading={signalsLoading}
            roomSignals={roomSignals}
            onLoadMoreVisitors={visitorCursor ? loadMoreVisitors : undefined}
            loadingVisitors={loadingVisitors}
            loading={analyticsLoading}
          />
        )}

        {activeTab === "settings" && (
          <DataRoomSettingsPanel
            isPublic={!!room.is_public}
            onTogglePublic={() => {
              if (room.is_public) {
                void handleMakePrivate();
                return;
              }
              void handleCopyLink();
            }}
            onEditRoom={() => navigate(`/rooms/${roomId}/edit`)}
            onDeleteRoom={() => setConfirmDelete(true)}
            shareUrlLabel={shareUrlLabel}
          />
        )}
      </div>

      {/* ── Delete Confirmation ── */}
      <AlertDialog
        open={confirmDelete}
        onOpenChange={(open) => {
          if (!open && !deleting) {
            setConfirmDelete(false);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {room.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete this room? This action cannot be
              undone and all visitors will be revoked access. Your original
              decks remain intact.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-ui-destructive text-ui-canvas hover:brightness-95"
              onClick={(e) => {
                e.preventDefault();
                handleDeleteRoom();
              }}
              disabled={deleting}
            >
              {deleting ? "Deleting..." : "Delete Room"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Document Picker */}
      <DocumentPicker
        isOpen={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onAdd={handleAddDocuments}
        excludeDeckIds={documents.map((d) => d.deck_id)}
      />

      <DataRoomFolderModal
        isOpen={folderModalOpen}
        onClose={() => {
          setFolderModalOpen(false);
          setEditingFolder(null);
        }}
        onSubmit={handleSaveFolder}
        existingTags={tags}
        initialData={
          editingFolder
            ? {
                name: editingFolder.name,
                color: editingFolder.color as FolderColorKey,
                tagIds: editingFolder.tags.map((tag: DataRoomTag) => tag.id),
              }
            : null
        }
      />

      <DataRoomTagsModal
        isOpen={tagModalOpen}
        onClose={() => setTagModalOpen(false)}
        tags={tags}
        onCreate={handleCreateTag}
        onUpdate={handleUpdateTag}
        onDelete={handleDeleteTag}
      />

      <AlertDialog
        open={!!deletingFolder}
        onOpenChange={(open) => {
          if (!open && !isFolderDeletePending) {
            setDeletingFolder(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete "{deletingFolder?.name}" permanently?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This will remove the folder, but documents inside will return to
              Unorganized.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isFolderDeletePending}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-ui-destructive text-ui-canvas hover:brightness-95"
              onClick={(e) => {
                e.preventDefault();
                void handleDeleteFolder();
              }}
              disabled={isFolderDeletePending}
            >
              {isFolderDeletePending ? "Deleting..." : "Delete Folder"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

    </WorkspaceShell>
  );
}

function DataRoomContentSection({
  folders,
  tags,
  foldersLoading,
  folderDocumentCounts,
  activeFolderId,
  onSelectFolder,
  onNewDeck,
  onAddExisting,
  onNewFolder,
  onEditFolder,
  onUpdateFolderTags,
  onDeleteFolder,
  onEditTags,
  search,
  selectedTagId,
  onSelectedTagChange,
  documents,
  visibleDocuments,
  documentMatchInfo,
  onRemoveDocument,
  onReorderDocuments,
  onUpdateDocumentTags,
  onMoveDocumentToFolder,
  onViewAnalytics,
  onEditDeck,
}: {
  folders: DataRoomFolderWithTags[];
  tags: DataRoomTag[];
  foldersLoading: boolean;
  folderDocumentCounts: Map<string, number>;
  activeFolderId: string | null;
  onSelectFolder: (folderId: string | null) => void;
  onNewDeck: () => void;
  onAddExisting: () => void;
  onNewFolder: () => void;
  onEditFolder: (folder: DataRoomFolderWithTags) => void;
  onUpdateFolderTags: (folder: DataRoomFolderWithTags, tagIds: string[]) => Promise<void>;
  onDeleteFolder: (folder: DataRoomFolderWithTags) => void;
  onEditTags: () => void;
  search: ReturnType<typeof useMetadataSearchState>;
  selectedTagId: string | null;
  onSelectedTagChange: (tagId: string | null) => void;
  documents: DataRoomDocument[];
  visibleDocuments: DataRoomDocument[];
  documentMatchInfo: Record<string, DataRoomDocumentSearchResult>;
  onRemoveDocument: (deckId: string) => Promise<void>;
  onReorderDocuments: (orderedDeckIds: string[]) => Promise<void>;
  onUpdateDocumentTags: (documentId: string, tagIds: string[]) => Promise<void>;
  onMoveDocumentToFolder: (documentId: string, folderId: string | null) => Promise<void>;
  onViewAnalytics: (deckId: string) => void;
  onEditDeck: (deckId: string) => void;
}) {
  return (
    <div className="space-y-5 md:space-y-6">
      <DataRoomContentToolbar
        onNewDeck={onNewDeck}
        onAddExisting={onAddExisting}
        onNewFolder={onNewFolder}
        onEditTags={onEditTags}
        searchControl={
          <MetadataSearchMenu
            filter={search.filter}
            isActive={search.isActive || selectedTagId !== null}
            onModeChange={search.setMode}
            onQueryChange={search.setQuery}
            onDatePresetChange={search.setDatePreset}
            onCustomDateRangeChange={search.setCustomDateRange}
            onClear={() => {
              search.resetFilter();
              onSelectedTagChange(null);
            }}
            resultCount={visibleDocuments.length}
            triggerLabel="Search"
            namePlaceholder="Search document titles..."
            filterOptions={tags.map((tag) => ({
              id: tag.id,
              name: tag.name,
              color: tag.color,
            }))}
            selectedFilterId={selectedTagId}
            onFilterChange={onSelectedTagChange}
            filterEmptyMessage="No tags created"
          />
        }
      />

      <DataRoomFolderStrip
        folders={folders}
        tags={tags}
        folderDocumentCounts={folderDocumentCounts}
        loading={foldersLoading}
        activeFolderId={activeFolderId}
        onSelectFolder={onSelectFolder}
        onCreateFolder={onNewFolder}
        onEditFolder={onEditFolder}
        onUpdateFolderTags={onUpdateFolderTags}
        onDeleteFolder={onDeleteFolder}
      />

      <div className="overflow-hidden rounded-lg border border-ui-border bg-ui-surface">
        <div className="flex flex-col gap-3 border-b border-ui-border px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="flex items-center gap-3 min-w-0">
            <FileText size={16} className="text-ui-muted" />
            <h2 className="truncate text-base font-semibold text-ui-text">
              {activeFolderId
                ? folders.find((folder) => folder.id === activeFolderId)?.name ??
                  "Documents / Decks"
                : "Uncategorized documents"}
            </h2>
            <span className="inline-flex items-center rounded-md border border-ui-border bg-ui-subtle px-2 py-0.5 text-[10px] font-semibold text-ui-muted">
              {visibleDocuments.length}
            </span>
          </div>
        </div>
        {visibleDocuments.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-14 text-center sm:px-6">
            <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-ui-border bg-ui-subtle text-ui-muted">
              <FileText size={22} />
            </div>
            <p className="text-sm font-semibold text-ui-text">
              {documents.length === 0 ? "No assets yet" : "No matching assets"}
            </p>
            <p className="text-xs text-ui-muted">
              {documents.length === 0
                ? "Add decks to gate them inside this room."
                : "Try another title, tag, or clear the current search."}
            </p>
            {documents.length === 0 ? (
              <div className="mt-3 flex w-full max-w-sm flex-col gap-3 sm:flex-row sm:justify-center">
                <DataRoomContentActionButton
                  onClick={onNewDeck}
                  icon={<Plus size={16} />}
                  variant="primary"
                >
                  New Deck
                </DataRoomContentActionButton>
                <DataRoomContentActionButton
                  onClick={onAddExisting}
                  icon={<FolderInput size={16} />}
                >
                  Add Existing
                </DataRoomContentActionButton>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="p-2 sm:p-3">
            <RoomDocumentList
              documents={visibleDocuments}
              documentMatchInfo={documentMatchInfo}
              onRemove={onRemoveDocument}
              onReorder={onReorderDocuments}
              folderOptions={folders.map((folder) => ({
                id: folder.id,
                name: folder.name,
              }))}
              onMoveToFolder={onMoveDocumentToFolder}
              availableTags={tags}
              onUpdateDocumentTags={onUpdateDocumentTags}
              onViewAnalytics={onViewAnalytics}
              onEditDeck={onEditDeck}
            />
          </div>
        )}
      </div>
    </div>
  );
}

export default DataRoomDetail;

