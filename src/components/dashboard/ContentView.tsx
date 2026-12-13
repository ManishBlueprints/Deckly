import { useAuth } from "../../contexts/AuthContext";
import { useEffect, useMemo, useState } from "react";
import { DecksTable } from "./DecksTable";
import { useDecks } from "../../hooks/useDecks";
import { useUserTotalStats } from "../../hooks/useUserTotalStats";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { deckService } from "../../services/deckService";
import { organizerService } from "../../services/organizerService";
import { MetadataSearchMenu } from "../search/MetadataSearchMenu";
import { useMetadataSearchState } from "../../hooks/useMetadataSearchState";
import { filterContentLibraryDecks } from "../../utils/metadataSearchAdapters";
import { ManageTagsModal } from "../saved-decks/ManageTagsModal";
import { ManageTagsButton } from "../shared/ManageTagsButton";
import { DeckWithAnalytics, LibraryTag } from "../../types";
import { WorkspacePage, SummaryLine } from "../layout/page-patterns";
import { Circle } from "lucide-react";

export function ContentView() {
  const { session, profile } = useAuth();
  const queryClient = useQueryClient();
  const userId = session?.user?.id;

  const {
    data: decks = [],
    isLoading: decksLoading,
    isFetching: decksFetching,
  } = useDecks(userId);
  const {
    data: stats,
    isLoading: statsLoading,
    isFetching: statsFetching,
  } = useUserTotalStats(userId);
  const { data: tags = [] } = useQuery({
    queryKey: ["library-tags", userId],
    queryFn: () => organizerService.getTags(userId),
    enabled: !!userId,
    staleTime: 30_000,
  });

  const loading = (decksLoading || statsLoading) && decks.length === 0;
  const isRefreshing = decksFetching || statsFetching;
  const search = useMetadataSearchState("content_library");
  const [selectedTagId, setSelectedTagId] = useState<string | null>(null);
  const hasActiveSearch = search.isActive || selectedTagId !== null;
  const filteredDecks = useMemo(
    () => filterContentLibraryDecks(decks, search.filter, selectedTagId),
    [decks, search.filter, selectedTagId],
  );
  const hasSearchResults = filteredDecks.length > 0;
  const [isManageTagsModalOpen, setIsManageTagsModalOpen] = useState(false);
  useEffect(() => {
    if (selectedTagId && !tags.some((tag) => tag.id === selectedTagId)) {
      setSelectedTagId(null);
    }
  }, [selectedTagId, tags]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const handleDeleteDeck = async (deck: any) => {
    try {
      const { dbDeleted, assetsDeleted, deletionPending, cleanupError } = await deckService.deleteDeck(deck.id, deck.file_url, deck.slug);
      
      if (!dbDeleted && !deletionPending) {
        throw new Error("Failed to delete deck from database");
      }

      if (deletionPending) {
        console.warn("Deck is hidden while database deletion is retried.", { deckId: deck.id, error: cleanupError });
      }

      if (!assetsDeleted) {
        console.warn("Deck removed from UI but storage cleanup failed.", { deckId: deck.id, error: cleanupError });
      }

      // Invalidate queries to trigger refetch
      queryClient.invalidateQueries({ queryKey: ["decks", session?.user?.id] });
      queryClient.invalidateQueries({
        queryKey: ["user-total-stats", session?.user?.id],
      });
    } catch (err) {
      console.error("Failed to delete deck:", err);
      alert("Error deleting deck. Please try again.");
      throw err; // Propagate error to DecksTable
    }
  };

  const handleCreateTag = async (name: string, color: string) => {
    const createdTag = await organizerService.createTag(name, color);
    if (userId) {
      queryClient.setQueryData<LibraryTag[]>(["library-tags", userId], (prev) => [
        ...(prev ?? []),
        createdTag,
      ]);
    }
    return createdTag;
  };

  const handleUpdateTag = async (tagId: string, name: string, color: string) => {
    await organizerService.updateTag(tagId, name, color);
    if (!userId) return;

    queryClient.setQueryData<LibraryTag[]>(["library-tags", userId], (prev) =>
      (prev ?? []).map((tag) =>
        tag.id === tagId ? { ...tag, name, color } : tag,
      ),
    );
    queryClient.setQueryData<DeckWithAnalytics[]>(["decks", userId], (prev) =>
      (prev ?? []).map((deck) => ({
        ...deck,
        tags: (deck.tags ?? []).map((tag) =>
          tag.id === tagId ? { ...tag, name, color } : tag,
        ),
      })),
    );
  };

  const handleDeleteTag = async (tagId: string) => {
    await organizerService.deleteTag(tagId);
    if (!userId) return;

    queryClient.setQueryData<LibraryTag[]>(["library-tags", userId], (prev) =>
      (prev ?? []).filter((tag) => tag.id !== tagId),
    );
    queryClient.setQueryData<DeckWithAnalytics[]>(["decks", userId], (prev) =>
      (prev ?? []).map((deck) => ({
        ...deck,
        tags: (deck.tags ?? []).filter((tag) => tag.id !== tagId),
      })),
    );
  };

  const handleUpdateDeckTags = async (deckId: string, tagIds: string[]) => {
    if (!userId) {
      throw new Error("Not authenticated");
    }

    const previousDecks = queryClient.getQueryData<DeckWithAnalytics[]>(["decks", userId]);
    const latestTags =
      queryClient.getQueryData<LibraryTag[]>(["library-tags", userId]) ?? tags;
    const selectedTags = latestTags.filter((tag) => tagIds.includes(tag.id));

    queryClient.setQueryData<DeckWithAnalytics[]>(["decks", userId], (prev) =>
      (prev ?? []).map((deck) =>
        deck.id === deckId ? { ...deck, tags: selectedTags } : deck,
      ),
    );

    try {
      await deckService.updateDeckTags(deckId, tagIds);
      await queryClient.invalidateQueries({ queryKey: ["decks", userId] });
    } catch (err) {
      if (previousDecks) {
        queryClient.setQueryData(["decks", userId], previousDecks);
      }
      throw err;
    }
  };

  return (
    <WorkspacePage
      title="Content"
      description="Manage your decks, links, and engagement."
      summary={<SummaryLine><Circle size={9} fill="currentColor" className="text-ui-primary" /><span><strong className="font-mono font-medium text-ui-text">{decks.length}</strong> {decks.length === 1 ? "deck" : "decks"}</span><span>·</span><span><strong className="font-mono font-medium text-ui-text">{stats?.totalViews || 0}</strong> total views</span></SummaryLine>}
      toolbar={
        <div className="flex items-center gap-2.5">
          <MetadataSearchMenu
            filter={search.filter}
            isActive={hasActiveSearch}
            onModeChange={search.setMode}
            onQueryChange={search.setQuery}
            onDatePresetChange={search.setDatePreset}
            onCustomDateRangeChange={search.setCustomDateRange}
            onClear={() => {
              search.resetFilter();
              setSelectedTagId(null);
            }}
            resultCount={filteredDecks.length}
            triggerLabel="Search"
            namePlaceholder="Search deck titles..."
            filterOptions={tags.map((tag) => ({
              id: tag.id,
              name: tag.name,
              color: tag.color,
            }))}
            selectedFilterId={selectedTagId}
            onFilterChange={setSelectedTagId}
            filterEmptyMessage="No tags created"
          />
          <ManageTagsButton
            onClick={() => setIsManageTagsModalOpen(true)}
            className="h-10 w-10 rounded-md bg-ui-surface text-[13px] font-medium md:gap-2 md:px-4"
            label="Edit tags"
          />
        </div>
      }
    >

      {/* Subtle refresh indicator */}
      {isRefreshing && !loading && (
        <div className="absolute top-0 right-0 py-2 flex items-center gap-2">
          <div className="w-2 h-2 bg-deckly-primary rounded-full animate-ping shadow-[0_0_10px_rgba(34,197,94,0.5)]" />
          <span className="text-[8px] font-bold uppercase tracking-widest text-deckly-primary/70">
            Syncing...
          </span>
        </div>
      )}

      <DecksTable
        decks={filteredDecks}
        workspaceSlug={profile?.handle || ""}
        loading={loading}
        onDelete={handleDeleteDeck}
        availableTags={tags}
        onUpdateTags={handleUpdateDeckTags}
        emptyMessage={
          hasActiveSearch && !hasSearchResults
            ? "No decks match the current search"
          : "No decks uploaded yet"
        }
      />

      <ManageTagsModal
        isOpen={isManageTagsModalOpen}
        onClose={() => setIsManageTagsModalOpen(false)}
        tags={tags}
        onCreate={handleCreateTag}
        onUpdate={handleUpdateTag}
        onDelete={handleDeleteTag}
      />
    </WorkspacePage>
  );
}
