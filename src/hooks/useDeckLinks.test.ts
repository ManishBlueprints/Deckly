/// <reference types="vitest/globals" />

const reactQueryMocks = vi.hoisted(() => ({
  invalidateQueries: vi.fn(() => Promise.resolve()),
  getQueryState: vi.fn(),
  useQuery: vi.fn((options: unknown) => options),
  useMutation: vi.fn((options: {
    mutationFn: (variables?: unknown) => Promise<unknown>;
    onSuccess?: (data: unknown, variables: unknown) => Promise<void> | void;
  }) => ({
    mutateAsync: async (variables?: unknown) => {
      const data = await options.mutationFn(variables);
      await options.onSuccess?.(data, variables);
      return data;
    },
  })),
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: reactQueryMocks.useQuery,
  useMutation: reactQueryMocks.useMutation,
  useQueryClient: vi.fn(() => ({
    invalidateQueries: reactQueryMocks.invalidateQueries,
    getQueryState: reactQueryMocks.getQueryState,
  })),
}));

vi.mock("../services/deckLinkService", () => ({
  deckLinkService: {
    listDeckLinks: vi.fn(async () => []),
    createDeckLink: vi.fn(async () => ({ id: "link-1" })),
    createDefaultDeckLink: vi.fn(async () => ({ id: "link-1" })),
    enableDeckLink: vi.fn(async () => ({ id: "link-1" })),
    disableDeckLink: vi.fn(async () => ({ id: "link-1" })),
    deleteDeckLink: vi.fn(async () => undefined),
  },
}));

const analyticsMocks = vi.hoisted(() => ({ capture: vi.fn() }));
vi.mock("../services/productAnalytics", () => ({
  productAnalytics: analyticsMocks,
}));

import {
  deckLinkQueryKeys,
  useCreateDeckLink,
  useDeleteDeckLink,
  useDeckLinks,
  useDisableDeckLink,
  useEnableDeckLink,
} from "./useDeckLinks";
import { deckLinkService } from "../services/deckLinkService";

describe("useDeckLinks hooks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    reactQueryMocks.getQueryState.mockReset();
  });

  it("uses a stable deck link query key", () => {
    useDeckLinks("deck-1", "user-1");

    expect(reactQueryMocks.useQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: deckLinkQueryKeys.list("deck-1", "user-1"),
        enabled: true,
      }),
    );
  });

  it("invalidates link, deck list, and deck detail queries after create", async () => {
    const mutation = useCreateDeckLink("deck-1", "user-1");

    await mutation.mutateAsync({
      linkName: "Investor Follow-up",
      linkAlias: "investor-follow-up",
    });

    expect(deckLinkService.createDeckLink).toHaveBeenCalledWith(
      "deck-1",
      { linkName: "Investor Follow-up", linkAlias: "investor-follow-up" },
      "user-1",
    );
    expect(reactQueryMocks.invalidateQueries).toHaveBeenCalledWith({
      queryKey: deckLinkQueryKeys.list("deck-1", "user-1"),
    });
    expect(reactQueryMocks.invalidateQueries).toHaveBeenCalledWith({
      queryKey: deckLinkQueryKeys.deckList("user-1"),
    });
    expect(reactQueryMocks.invalidateQueries).toHaveBeenCalledWith({
      queryKey: deckLinkQueryKeys.deckDetail("deck-1"),
    });
  });

  it("uses the refreshed cache for create/delete counts without an extra links request", async () => {
    reactQueryMocks.getQueryState.mockReturnValueOnce({
      status: "success", isInvalidated: false, data: [{ id: "link-1" }],
    });
    const createMutation = useCreateDeckLink("deck-1", "user-1");

    await expect(createMutation.mutateAsync(undefined)).resolves.toEqual({ id: "link-1" });
    expect(analyticsMocks.capture).toHaveBeenCalledWith("deck_link_created", expect.objectContaining({ link_count_after: 1 }));

    reactQueryMocks.getQueryState.mockImplementation((key) => {
      return key[0] === "deck-links"
        ? { status: "success", isInvalidated: true, data: [{ id: "link-1" }] }
        : { status: "success", isInvalidated: false, data: [{ id: "deck-1", total_link_count: 0 }] };
    });
    analyticsMocks.capture.mockReturnValueOnce(new Promise(() => {}));
    const deleteMutation = useDeleteDeckLink("deck-1", "user-1");

    await expect(deleteMutation.mutateAsync("link-1")).resolves.toBeUndefined();
    expect(analyticsMocks.capture).toHaveBeenCalledWith("deck_link_deleted", expect.objectContaining({ link_count_after: 0 }));
    expect(deckLinkService.listDeckLinks).not.toHaveBeenCalled();
  });

  it("records the mutation without a guessed count when no refreshed data is available", async () => {
    await useDeleteDeckLink("deck-1", "user-1").mutateAsync("link-1");
    expect(analyticsMocks.capture.mock.lastCall?.[1]).not.toHaveProperty("link_count_after");
    expect(deckLinkService.listDeckLinks).not.toHaveBeenCalled();
  });

  it("invalidates the same cache paths after enable and disable mutations", async () => {
    const enableMutation = useEnableDeckLink("deck-1", "user-1");
    const disableMutation = useDisableDeckLink("deck-1", "user-1");

    await enableMutation.mutateAsync("link-1");
    await disableMutation.mutateAsync("link-1");

    expect(deckLinkService.enableDeckLink).toHaveBeenCalledWith("deck-1", "link-1", "user-1");
    expect(deckLinkService.disableDeckLink).toHaveBeenCalledWith("deck-1", "link-1", "user-1");
    expect(reactQueryMocks.invalidateQueries).toHaveBeenNthCalledWith(1, {
      queryKey: deckLinkQueryKeys.list("deck-1", "user-1"),
    });
    expect(reactQueryMocks.invalidateQueries).toHaveBeenNthCalledWith(2, {
      queryKey: deckLinkQueryKeys.deckDetail("deck-1"),
    });
    expect(reactQueryMocks.invalidateQueries).toHaveBeenNthCalledWith(3, {
      queryKey: deckLinkQueryKeys.deckList("user-1"),
    });
    expect(reactQueryMocks.invalidateQueries).toHaveBeenNthCalledWith(4, {
      queryKey: deckLinkQueryKeys.list("deck-1", "user-1"),
    });
    expect(reactQueryMocks.invalidateQueries).toHaveBeenNthCalledWith(5, {
      queryKey: deckLinkQueryKeys.deckDetail("deck-1"),
    });
    expect(reactQueryMocks.invalidateQueries).toHaveBeenNthCalledWith(6, {
      queryKey: deckLinkQueryKeys.deckList("user-1"),
    });
  });

  it("does not call enable service or invalidate queries without a deck id", async () => {
    const enableMutation = useEnableDeckLink(undefined, "user-1");

    await expect(enableMutation.mutateAsync("link-1")).rejects.toThrow(
      "A deck ID is required to enable a deck link.",
    );

    expect(deckLinkService.enableDeckLink).not.toHaveBeenCalled();
    expect(reactQueryMocks.invalidateQueries).not.toHaveBeenCalled();
  });

  it("does not call disable service or invalidate queries without a deck id", async () => {
    const disableMutation = useDisableDeckLink(undefined, "user-1");

    await expect(disableMutation.mutateAsync("link-1")).rejects.toThrow(
      "A deck ID is required to disable a deck link.",
    );

    expect(deckLinkService.disableDeckLink).not.toHaveBeenCalled();
    expect(reactQueryMocks.invalidateQueries).not.toHaveBeenCalled();
  });
});
