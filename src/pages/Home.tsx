import { useEffect } from "react";
import { useAuth } from "../contexts/AuthContext";
import { useDecks } from "../hooks/useDecks";
import { DashboardView } from "../components/dashboard/DashboardView";
import { EmptyStateOverlay } from "../components/dashboard/EmptyStateOverlay";
import { HomeTour } from "../components/tours/HomeTour";
import { useQueryClient } from "@tanstack/react-query";
import { dataRoomService } from "../services/dataRoomService";
import { organizerService } from "../services/organizerService";
import { dataRoomLibraryService } from "../services/dataRoomLibraryService";
import { useStartupMilestone } from "../services/startupTiming";

const DEFAULT_STALE_TIME = 30000;

function Home() {
  const { session } = useAuth();
  const userId = session?.user?.id;
  const {
    data,
    isSuccess,
  } = useDecks(userId);
  const decks = data ?? [];
  const confirmedEmpty = isSuccess && decks.length === 0;

  useStartupMilestone("dashboard.empty_state", confirmedEmpty);

  // Preload non-critical lists and route chunks only after the workspace is
  // known to have decks, so they do not compete with startup data.
  const queryClient = useQueryClient();
  useEffect(() => {
    const preloadTimers: ReturnType<typeof setTimeout>[] = [];
    if (userId && isSuccess && decks.length > 0) {
      const timer = setTimeout(() => {
        // 1. Data Prefetching (Main lists - metadata only)
        queryClient.prefetchQuery({
          queryKey: ["data-rooms"],
          queryFn: () => dataRoomService.getDataRooms(),
          staleTime: DEFAULT_STALE_TIME,
        });

        queryClient.prefetchQuery({
          queryKey: ["library-decks", userId],
          queryFn: () => organizerService.getSavedDecksOrganized(userId),
          staleTime: DEFAULT_STALE_TIME,
        });

        queryClient.prefetchQuery({
          queryKey: ["saved-data-rooms", userId],
          queryFn: () => dataRoomLibraryService.getSavedRooms(),
          staleTime: DEFAULT_STALE_TIME,
        });

        queryClient.prefetchQuery({
          queryKey: ["library-folders", userId],
          queryFn: () => organizerService.getFolders(userId),
          staleTime: DEFAULT_STALE_TIME,
        });

        queryClient.prefetchQuery({
          queryKey: ["library-tags", userId],
          queryFn: () => organizerService.getTags(userId),
          staleTime: DEFAULT_STALE_TIME,
        });

        // 2. Code Preloading (Lazy chunks)
        const preloadPages = [
          () => import("./DataRoomsPage"),
          () => import("./ContentPage"),
          () => import("./SavedLibrary"),
          () => import("./Profile"),
          () => import("./Viewer"),
        ];

        // Execute preloads sequentially to avoid network congestion
        preloadPages.forEach((preload, idx) => {
          const pTimer = setTimeout(() => preload().catch(() => {}), idx * 500);
          preloadTimers.push(pTimer);
        });
      }, 2000);

      return () => {
        clearTimeout(timer);
        preloadTimers.forEach((preloadTimer) => clearTimeout(preloadTimer));
      };
    }
  }, [userId, isSuccess, decks.length, queryClient]);

  return (
    <>
      {isSuccess && <HomeTour deckCount={decks.length} />}
      <div className="mx-auto w-full max-w-[1440px] px-4 pb-12 pt-6 sm:px-6 lg:px-10 lg:pt-8">
        {confirmedEmpty ? (
          <EmptyStateOverlay />
        ) : (
          <DashboardView tourReady={isSuccess && decks.length > 0} />
        )}
      </div>
    </>
  );
}

export default Home;
