// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { deckLinkQueryKeys } from "../../hooks/useDeckLinks";
import type { DeckLink, DeckWithAnalytics } from "../../types";
import { DecksTable } from "./DecksTable";

const mocks = vi.hoisted(() => ({ listDeckLinks: vi.fn() }));
vi.mock("../../services/deckLinkService", () => ({ deckLinkService: mocks }));

const timestamp = "2026-05-14T00:00:00.000Z";
const deck: DeckWithAnalytics = {
  id: "deck-1", title: "Seed round", slug: "seed-round", user_id: "user-1", file_url: "",
  pages: [], status: "PROCESSED", display_order: 0, created_at: timestamp,
  total_views: 0, save_count: 0, last_viewed_at: null,
};
const link: DeckLink = {
  id: "link-1", deck_id: deck.id, link_name: "Cached link", link_alias: null, public_token: "test-token",
  is_enabled: true, is_primary: true, created_at: timestamp, updated_at: timestamp,
  share_url: "https://example.invalid/founder/seed-round",
};

afterEach(() => {
  cleanup();
  mocks.listDeckLinks.mockReset();
});

it("keeps cached links and actions visible after a failed refresh, then updates on Retry", async () => {
  const client = new QueryClient();
  client.setQueryData(deckLinkQueryKeys.list(deck.id, deck.user_id), [link], { updatedAt: Date.now() - 31_000 });
  mocks.listDeckLinks
    .mockRejectedValueOnce(new Error("Loading sharing links timed out."))
    .mockResolvedValue([{ ...link, link_name: "Refreshed link" }]);
  render(createElement(QueryClientProvider, { client },
    createElement(MemoryRouter, null, createElement(DecksTable, { decks: [deck], workspaceSlug: "founder" })),
  ));

  fireEvent.click(screen.getAllByRole("button", { name: "Expand links for Seed round" })[0]);
  const panel = within(screen.getAllByTestId("deck-link-panel-deck-1")[0]);
  const retry = await panel.findByRole("button", { name: "Retry" });
  expect(panel.getByText("Cached link")).toBeTruthy();
  expect(panel.getByRole("button", { name: "Create link" })).toBeTruthy();

  fireEvent.click(retry);
  expect(await panel.findByText("Refreshed link")).toBeTruthy();
  expect(panel.queryByRole("button", { name: "Retry" })).toBeNull();
  expect(mocks.listDeckLinks).toHaveBeenCalledTimes(2);
});
