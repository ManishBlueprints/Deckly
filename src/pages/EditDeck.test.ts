// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { deckLinkQueryKeys } from "../hooks/useDeckLinks";
import type { Deck, DeckLink } from "../types";
import EditDeck from "./EditDeck";

const mocks = vi.hoisted(() => ({
  getDeckById: vi.fn(),
  auth: { session: { user: { id: "owner-1" } }, profile: { handle: "founder" } },
}));
vi.mock("../services/deckService", () => ({ deckService: mocks }));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => mocks.auth }));
vi.mock("../components/layout/WorkspaceShell", () => ({
  WorkspaceShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../components/dashboard/DeckSettingsForm", () => ({
  DeckSettingsForm: ({ deck, onUpdate }: { deck: Deck; onUpdate: (deck: Deck) => void }) =>
    createElement("button", { onClick: () => onUpdate({ ...deck, slug: "renamed-round" }) }, "Rename deck"),
}));

afterEach(cleanup);

it("keeps the renamed primary URL and explicit aliases when the link refresh fails", async () => {
  const client = new QueryClient();
  const key = deckLinkQueryKeys.list("deck-1", "owner-1");
  const primary = { id: "primary", link_alias: null, share_url: "https://deckly.space/founder/seed-round" };
  const alias = { id: "alias", link_alias: "private", share_url: "https://deckly.space/founder/private" };
  client.setQueryData(key, [primary, alias]);
  mocks.getDeckById.mockResolvedValue({ id: "deck-1", user_id: "owner-1", slug: "seed-round", title: "Seed", pages: [] });

  function ActiveLinkPanel() {
    useQuery({ queryKey: key, queryFn: async () => { throw new Error("Refresh failed"); }, staleTime: Infinity, retry: false });
    return null;
  }
  render(createElement(QueryClientProvider, { client },
    createElement(ActiveLinkPanel),
    createElement(MemoryRouter, { initialEntries: ["/edit/deck-1"] },
      createElement(Routes, null, createElement(Route, { path: "/edit/:deckId", element: createElement(EditDeck) })),
    ),
  ));
  fireEvent.click(await screen.findByRole("button", { name: "Rename deck" }));
  await waitFor(() => expect(client.getQueryState(key)?.status).toBe("error"));
  const links = client.getQueryData<DeckLink[]>(key);
  expect(links?.[0].share_url).toMatch(/\/founder\/renamed-round$/);
  expect(links?.[1]).toEqual(alias);
});
