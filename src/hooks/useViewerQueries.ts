import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { deckService } from "../services/deckService";
import { noteService } from "../services/noteService";
import { getSessionUserId } from "../services/authSession";

const viewerQueryKeys = {
    deckSaved: (deckId: string | undefined, userId: string | undefined) =>
        ["deck-saved", deckId, userId] as const,
    investorNotes: (deckId: string | undefined, userId: string | undefined) =>
        ["investor-notes", deckId, userId] as const,
};

export function useIsDeckSaved(
    deckId: string | undefined,
    userId: string | undefined,
) {
    return useQuery({
        queryKey: viewerQueryKeys.deckSaved(deckId, userId),
        queryFn: () => deckService.isDeckSaved(deckId!),
        enabled: !!deckId && !!userId,
    });
}

export function useInvestorNotes(
    deckId: string | undefined,
    userId: string | undefined,
) {
    return useQuery({
        queryKey: viewerQueryKeys.investorNotes(deckId, userId),
        queryFn: () => noteService.getNote(deckId!),
        enabled: !!deckId && !!userId,
    });
}

export function useSaveToLibraryMutation(userId: string | undefined) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: ({ deckId, save }: { deckId: string; save: boolean }) => {
            if (!userId) {
                return Promise.reject(new Error("User must be authenticated to save decks"));
            }
            return save
                ? deckService.saveToLibrary(deckId)
                : deckService.removeFromLibrary(deckId);
        },
        onMutate: async ({ deckId, save }) => {
            // Bail early if userId is undefined to avoid invalid cache keys
            if (!userId) {
                return {};
            }

            const queryKey = viewerQueryKeys.deckSaved(deckId, userId);

            // Cancel any outgoing refetches
            await queryClient.cancelQueries({
                queryKey,
            });

            // Snapshot the previous value
            const previousSaved = queryClient.getQueryData(queryKey);

            // Optimistically update to the new value
            queryClient.setQueryData(queryKey, save);

            return { previousSaved, savedUserId: userId };
        },
        onError: (_err, { deckId }, context) => {
            // Rollback on error (only if userId was valid)
            if (context?.savedUserId && context.previousSaved !== undefined) {
                queryClient.setQueryData(
                    viewerQueryKeys.deckSaved(deckId, context.savedUserId),
                    context.previousSaved,
                );
            }
        },
        onSettled: (_data, _err, { deckId }, context) => {
            // Always refetch after error or success to ensure sync (only if userId is valid)
            if (context?.savedUserId) {
                queryClient.invalidateQueries({
                    queryKey: viewerQueryKeys.deckSaved(deckId, context.savedUserId),
                });
                queryClient.invalidateQueries({
                    queryKey: ["user-total-stats", context.savedUserId],
                });
            }
        },
    });
}

export function useSaveNoteMutation(userId: string | undefined, deckId: string) {
    const queryClient = useQueryClient();
    const mutationKey = ["save-deck-note", userId, deckId];

    return useMutation({
        mutationKey,
        scope: { id: JSON.stringify(mutationKey) },
        mutationFn: ({ content }: { content: string; verifyAccount?: boolean }) => {
            if (!userId) {
                return Promise.reject(new Error("User must be authenticated to save notes"));
            }
            return deckService.saveToLibrary(deckId, userId).then(() =>
                noteService.saveNote(deckId, content, userId)
            );
        },
        onMutate: async ({ content, verifyAccount }) => {
            if (!userId) return {};
            if (verifyAccount && await getSessionUserId() !== userId) {
                throw new Error("Active account changed");
            }

            const noteQueryKey = viewerQueryKeys.investorNotes(deckId, userId);
            const savedQueryKey = viewerQueryKeys.deckSaved(deckId, userId);

            await queryClient.cancelQueries({
                queryKey: noteQueryKey,
            });
            await queryClient.cancelQueries({
                queryKey: savedQueryKey,
            });
            const previousNote = queryClient.getQueryData(noteQueryKey);
            const previousSaved = queryClient.getQueryData(savedQueryKey);
            queryClient.setQueryData(noteQueryKey, content);
            queryClient.setQueryData(savedQueryKey, true);
            return { previousNote, previousSaved, savedUserId: userId };
        },
        onError: (_err, _variables, context) => {
            if (context?.savedUserId && context.previousNote !== undefined) {
                queryClient.setQueryData(
                    viewerQueryKeys.investorNotes(deckId, context.savedUserId),
                    context.previousNote,
                );
            }
            if (context?.savedUserId && context.previousSaved !== undefined) {
                queryClient.setQueryData(
                    viewerQueryKeys.deckSaved(deckId, context.savedUserId),
                    context.previousSaved,
                );
            }
        },
        onSettled: (_data, _err, _variables, context) => {
            if (context?.savedUserId) {
                queryClient.invalidateQueries({
                    queryKey: viewerQueryKeys.investorNotes(deckId, context.savedUserId),
                });
                queryClient.invalidateQueries({
                    queryKey: viewerQueryKeys.deckSaved(deckId, context.savedUserId),
                });
                queryClient.invalidateQueries({
                    queryKey: ["library-decks", context.savedUserId],
                });
                queryClient.invalidateQueries({
                    queryKey: ["user-total-stats", context.savedUserId],
                });
            }
        },
    });
}
