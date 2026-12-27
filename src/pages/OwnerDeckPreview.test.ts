// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import OwnerDeckPreview from "./OwnerDeckPreview";

const mocks = vi.hoisted(() => ({ getDeckById: vi.fn(), getDeckPayload: vi.fn() }));
vi.mock("../services/deckService", () => ({ deckService: mocks }));
vi.mock("../contexts/AuthContext", () => ({
  useAuth: () => ({ session: { user: { id: "owner-1" } }, profile: { handle: "owner" } }),
}));
vi.mock("../hooks/useViewerQueries", () => ({
  useIsDeckSaved: () => ({ data: false }),
  useSaveToLibraryMutation: () => ({ isPending: false }),
}));
vi.mock("../hooks/useAiSummaryPanel", () => ({ useAiSummaryPanel: () => ({ state: {} }) }));
vi.mock("../components/auth/AuthModal", () => ({ AuthModal: () => null }));
vi.mock("../components/viewer/NotesSidebar", () => ({ NotesSidebar: () => null }));
vi.mock("../components/viewer/AiSummarySidebar", () => ({ AiSummarySidebar: () => null }));
vi.mock("../components/dashboard/TierUpsellModal", () => ({ TierUpsellModal: () => null }));
vi.mock("../components/viewer/StandaloneDocumentViewer", () => ({
  StandaloneDocumentViewer: ({ deck, isOwner }: { deck: { file_url: string }; isOwner: boolean }) =>
    createElement("a", { href: deck.file_url }, isOwner ? "Owner document" : "Shared document"),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function renderPreview() {
  render(createElement(MemoryRouter, { initialEntries: ["/preview/deck/deck-1"] },
    createElement(Routes, null,
      createElement(Route, { path: "/preview/deck/:deckId", element: createElement(OwnerDeckPreview) }),
    ),
  ));
}

it("reuses the signed deck from one owner-scoped request", async () => {
  const fileUrl = "https://example.invalid/signed.pdf";
  mocks.getDeckById.mockResolvedValue({ id: "deck-1", user_id: "owner-1", file_url: fileUrl });
  renderPreview();

  const viewer = await screen.findByRole("link", { name: "Owner document" });
  expect(viewer.getAttribute("href")).toBe(fileUrl);
  expect(mocks.getDeckById).toHaveBeenCalledExactlyOnceWith("deck-1", "owner-1");
  expect(mocks.getDeckPayload).not.toHaveBeenCalled();
});

it("does not use a public fallback when the owner-scoped request is denied", async () => {
  mocks.getDeckById.mockRejectedValue(new Error("Deck not found"));
  renderPreview();

  expect(await screen.findByRole("heading", { name: "Preview Unavailable" })).toBeTruthy();
  expect(mocks.getDeckPayload).not.toHaveBeenCalled();
});
