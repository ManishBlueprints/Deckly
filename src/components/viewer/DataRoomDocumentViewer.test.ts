// @vitest-environment jsdom
import { createElement, useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Deck } from "../../types";
import { DataRoomDocumentViewer } from "./DataRoomDocumentViewer";
import { DataRoomSidebar } from "./DataRoomSidebar";
import { StandaloneDocumentViewer } from "./StandaloneDocumentViewer";
import { buildDataRoomSidebarSections } from "./dataRoomSidebarUtils";
import { ThemeProvider } from "../../contexts/ThemeContext";
import { PresentationThemeBoundary } from "../ui/presentation-theme-boundary";

const { requestSummary, sendChat, authPrompt, authState } = vi.hoisted(() => ({
  requestSummary: vi.fn(), sendChat: vi.fn(), authPrompt: vi.fn(),
  authState: { session: null as { user: { id: string } } | null },
}));
vi.mock("../../contexts/AuthContext", () => ({ useAuth: () => authState }));
vi.mock("../../hooks/useTierEntitlements", () => ({ useMyEntitlements: () => ({}) }));
vi.mock("../../services/aiSummaryService", () => ({
  aiSummaryService: { summarizeScope: requestSummary, sendChatMessage: sendChat },
}));
vi.mock("../../services/analyticsService", () => ({
  analyticsService: {
    trackAiSummaryRequested: vi.fn(), trackAiSummaryResolved: vi.fn(),
    trackAiSummaryChatSubmitted: vi.fn(), trackAiSummaryChatResolved: vi.fn(), trackAiSummaryAuthPrompt: authPrompt,
  },
}));
vi.mock("../auth/AuthModal", () => ({ AuthModal: () => null }));
vi.mock("../dashboard/TierUpsellModal", () => ({ TierUpsellModal: () => null }));

vi.mock("react-pdf", async () => {
  const { useEffect } = await import("react");
  const pdf = {
    numPages: 2,
    getPage: () => Promise.resolve({ getViewport: () => ({ width: 800, height: 600 }) }),
  };
  return {
    pdfjs: { GlobalWorkerOptions: {} },
    Document: ({ onLoadSuccess }: { onLoadSuccess: (document: typeof pdf) => void }) => {
      useEffect(() => { onLoadSuccess(pdf); }, [onLoadSuccess]);
      return null;
    },
    Page: () => null,
  };
});

vi.mock("../../hooks/useDeckAnalytics", () => ({
  useDeckAnalytics: () => ({ trackCurrentPage: vi.fn() }),
}));

const createDeck = (id: string, title: string, pages: number): Deck => ({
  id, title, slug: id, file_url: `/${id}.pdf`, status: "PROCESSED", user_id: "owner",
  display_order: 0, created_at: "2026-01-01",
  pages: Array.from({ length: pages }, (_, index) => ({ page_number: index + 1, image_url: `/${id}-${index}.png` })),
});
const overview = createDeck("overview", "Company overview", 2);
const financials = createDeck("financials", "Financial model", 0);
const summaryResult = (id: string, text: string) => ({
  status: "cached", summary_text: text, scope: { scope_id: id, content_hash: id },
  cache: { state: "ready", cached_reopen: true }, usage: { quota: null },
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((success, failure) => { resolve = success; reject = failure; });
  return { promise, resolve, reject };
}

function mountRoom(decks: Deck[], isOwner = false, initialPath = "/room/investors", roomAccess?: { handle: string; slug: string; password?: string; email?: string }) {
  const sections = buildDataRoomSidebarSections(decks.map((deck, index) => ({
    id: deck.id, data_room_id: "room", deck_id: deck.id, folder_id: index ? "finance" : null,
    display_order: index, added_at: "2026-01-01", deck,
  })), [{ id: "finance", name: "Finance" }]);
  function Room() {
    const [selectedDeck, setSelectedDeck] = useState<Deck | null>(decks[0] ?? null);
    return createElement(DataRoomDocumentViewer, {
      roomId: "room", roomName: "Investor room", sections, selectedDeck,
      onSelectDeck: setSelectedDeck, isOwner, roomAccess, children: null,
    });
  }
  return render(createElement(MemoryRouter, { initialEntries: [initialPath] },
    createElement(ThemeProvider, null,
      createElement(PresentationThemeBoundary, { followTheme: true, children: createElement(Room) }),
    ),
  ));
}

beforeEach(() => {
  requestSummary.mockReset().mockResolvedValue(summaryResult("overview", "Summary text"));
  sendChat.mockReset();
  authPrompt.mockClear();
  authState.session = null;
  localStorage.removeItem("deckly-theme");
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
});

it("consumes an explicit summary deep link once and waits for a click after switching", async () => {
  mountRoom([overview, financials], false, "/room/investors?ai=summary");
  await screen.findByRole("region", { name: "AI Summary for Company overview" });
  expect(requestSummary).toHaveBeenCalledExactlyOnceWith({
    scope_type: "deck", scope_id: overview.id, title: overview.title,
  });
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  fireEvent.click(screen.getByRole("button", { name: "Next document" }));
  expect(screen.queryByRole("region", { name: /^AI Summary for/ })).toBeNull();
  expect(requestSummary).toHaveBeenCalledTimes(1);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("deckly-theme");
});

it("sends shared room access with the selected document's summary request", async () => {
  const roomAccess = { handle: "owner", slug: "investors", password: "test-room-password", email: "reader@example.invalid" };
  mountRoom([overview], false, "/room/investors", roomAccess);
  fireEvent.click(screen.getByRole("button", { name: "AI Summary" }));
  await screen.findByText("Summary text");
  expect(requestSummary).toHaveBeenCalledExactlyOnceWith({
    scope_type: "deck", scope_id: overview.id, title: overview.title, room_access: roomAccess,
  });
});

it.each([false, true])("continues from the last image page into a PDF in the next folder (owner=%s)", async isOwner => {
  mountRoom([overview, financials], isOwner);
  expect(screen.getByText("Document 1 of 2")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "AI Summary" }));
  expect(requestSummary).toHaveBeenLastCalledWith({ scope_type: "deck", scope_id: overview.id, title: overview.title });
  expect(screen.getByText("Page 1 of 2")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Next document" })).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  expect(screen.getByText("Page 2 of 2")).toBeTruthy();
  expect(screen.getByText("Financial model")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Next document" }));
  expect(screen.getByText("Document 2 of 2")).toBeTruthy();
  await screen.findByText("Page 1 of 2");
  fireEvent.click(screen.getByRole("button", { name: "AI Summary" }));
  expect(requestSummary).toHaveBeenLastCalledWith({ scope_type: "deck", scope_id: financials.id, title: financials.title });
  expect(screen.queryByText("End of room")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  expect(screen.getByText("End of room")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Browse documents" }));
  const browser = screen.getByRole("dialog", { name: "Browse documents" });
  expect(within(browser).getByRole("button", { name: "Financial model" }).getAttribute("aria-current")).toBe("true");
  fireEvent.keyDown(window, { key: "ArrowLeft" });
  fireEvent.click(within(browser).getByRole("button", { name: "Close dialog" }));
  expect(screen.getByText("End of room")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Browse documents" }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Company overview/ }));
  expect(screen.getByText("Document 1 of 2")).toBeTruthy();
  expect(screen.getByText("Page 1 of 2")).toBeTruthy();
});

it("shows completion and keeps browsing available in a one-document room", () => {
  mountRoom([createDeck("only", "Only document", 1)]);
  expect(screen.getByText("Document 1 of 1")).toBeTruthy();
  expect(screen.getByText("End of room")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Next document" })).toBeNull();
  expect((screen.getByRole("button", { name: "Previous page" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole("button", { name: "Browse documents" })).toBeTruthy();
});

it.each([false, true])("discards a late summary and waits for intent on the next document (owner=%s)", async isOwner => {
  const first = deferred<unknown>();
  requestSummary.mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce(summaryResult("financials", "Financial summary"))
    .mockResolvedValueOnce(summaryResult("overview", "Cached overview summary"));
  mountRoom([overview, financials], isOwner);
  fireEvent.click(screen.getByRole("button", { name: "AI Summary" }));
  await screen.findByRole("region", { name: "AI Summary for Company overview" });
  fireEvent.click(screen.getByRole("button", { name: "Browse documents" }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Browse documents" })).getByRole("button", { name: /Company overview/ }));
  expect(screen.getByRole("region", { name: "AI Summary for Company overview" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  expect(screen.getByRole("region", { name: "AI Summary for Company overview" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Next document" }));
  expect(screen.queryByRole("region", { name: /^AI Summary for/ })).toBeNull();
  expect(requestSummary).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "AI Summary" }));
  await screen.findByText("Financial summary");
  await act(() => first.resolve(summaryResult("overview", "Late overview summary")));
  expect(screen.queryByText("Late overview summary")).toBeNull();
  expect(screen.getByRole("region", { name: "AI Summary for Financial model" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Show previous document" }));
  expect(screen.getByRole("region", { name: "AI Summary for Financial model" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Previous document" }));
  expect(screen.queryByRole("region", { name: /^AI Summary for/ })).toBeNull();
  expect(requestSummary).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: "AI Summary" }));
  await screen.findByText("Cached overview summary");
  expect(requestSummary).toHaveBeenCalledTimes(3);
});

it("ignores a chat failure after selecting another document", async () => {
  authState.session = { user: { id: "reader" } };
  const chat = deferred<never>();
  sendChat.mockReturnValueOnce(chat.promise);
  mountRoom([overview, financials]);
  fireEvent.click(screen.getByRole("button", { name: "AI Summary" }));
  await screen.findByText("Summary text");
  fireEvent.change(screen.getByRole("textbox", { name: "Chat message" }), { target: { value: "What is the revenue?" } });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  expect(sendChat).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  fireEvent.click(screen.getByRole("button", { name: "Next document" }));
  await act(() => chat.reject(Object.assign(new Error("Denied"), { status: 403 })));
  expect(authPrompt).not.toHaveBeenCalled();
  expect(screen.queryByRole("region", { name: /^AI Summary for/ })).toBeNull();
});

it("dismisses the summary from the toolbar and lets the room browser handle Escape first", async () => {
  mountRoom([overview, financials]);
  const trigger = screen.getByRole("button", { name: "AI Summary" });
  fireEvent.click(trigger);
  const panel = await screen.findByRole("region", { name: "AI Summary for Company overview" });
  await within(panel).findByText("Summary text");

  const browseTrigger = screen.getByRole("button", { name: "Browse documents" });
  fireEvent.click(browseTrigger);
  const browser = screen.getByRole("dialog", { name: "Browse documents" });
  fireEvent.keyDown(within(browser).getByRole("button", { name: "Close dialog" }), { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "Browse documents" })).toBeNull();
  expect(screen.getByRole("region", { name: "AI Summary for Company overview" })).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(browseTrigger));

  trigger.focus();
  expect(document.activeElement).toBe(trigger);
  fireEvent.keyDown(trigger, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("region", { name: "AI Summary for Company overview" })).toBeNull());
  expect(document.activeElement).toBe(trigger);
});

it("explains a document access restriction without offering an endless retry", async () => {
  requestSummary.mockRejectedValueOnce(Object.assign(new Error("Unavailable"), { status: 404 }));
  mountRoom([overview]);
  fireEvent.click(screen.getByRole("button", { name: "AI Summary" }));
  await screen.findByText("AI Summary is unavailable for this document with your current access.");
  expect(screen.queryByRole("button", { name: "Retry summary" })).toBeNull();
});

it.each(["This is not a startup pitch deck.", "**This document is a startup pitch deck.**"])(
  "omits the cached pitch-deck classification while preserving summary content",
  async classification => {
    requestSummary.mockResolvedValueOnce(summaryResult("overview", `${classification} The roadmap lists three milestones.`));
    mountRoom([overview]);
    fireEvent.click(screen.getByRole("button", { name: "AI Summary" }));
    await screen.findByText("The roadmap lists three milestones.");
    expect(screen.getByRole("region", { name: "AI Summary for Company overview" }).textContent).not.toMatch(/startup pitch deck/i);
  },
);

it("separates document processing from an AI request and requires explicit intent", async () => {
  mountRoom([{ ...overview, status: "CONVERTING" }]);
  fireEvent.click(screen.getByRole("button", { name: "AI Summary" }));
  await screen.findByText(/This document is still processing/);
  expect(requestSummary).not.toHaveBeenCalled();
});

it.each([false, true])("keeps the original PDF out of the room viewer while slides convert (preview=%s)", isOwner => {
  mountRoom([{ ...financials, status: "CONVERTING", display_mode: "interactive", file_type: "pdf", pages: [] }], isOwner);
  expect(screen.getByRole("status").textContent).toContain("Converting document…");
  expect(screen.queryByRole("navigation", { name: "Page navigation" })).toBeNull();
  expect(screen.getByRole("button", { name: "Browse documents" })).toBeTruthy();
});

it("lets readers retry a transient failure on the same document", async () => {
  requestSummary.mockRejectedValueOnce(new Error("Temporary outage"))
    .mockResolvedValueOnce(summaryResult("overview", "Recovered summary"));
  mountRoom([overview]);
  fireEvent.click(screen.getByRole("button", { name: "AI Summary" }));
  fireEvent.click(await screen.findByRole("button", { name: "Retry summary" }));
  await screen.findByText("Recovered summary");
  expect(requestSummary.mock.calls.map(([request]) => request.scope_id)).toEqual(["overview", "overview"]);
});

it("shows a quota action without immediately opening another dialog", async () => {
  requestSummary.mockResolvedValueOnce({
    ...summaryResult("overview", ""), status: "quota_limited",
    usage: { quota: { scope: "guest", remaining: 0 } },
  });
  mountRoom([overview]);
  const panel = async () => screen.findByRole("region", { name: "AI Summary for Company overview" });
  fireEvent.click(screen.getByRole("button", { name: "AI Summary" }));
  expect(await within(await panel()).findByRole("button", { name: "Sign in" })).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "Chat message" })).toBeNull();
});

it.each([false, true])("offers a previous document in either renderer (images=%s)", async images => {
  mountRoom(images ? [financials, overview] : [overview, financials]);
  await screen.findByText("Page 1 of 2");
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  fireEvent.click(screen.getByRole("button", { name: "Next document" }));
  await screen.findByText("Page 1 of 2");
  fireEvent.click(screen.getByRole("button", { name: "Show previous document" }));
  expect(screen.getByText("Document 2 of 2")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Previous document" })).toBeTruthy();

  fireEvent.keyDown(screen.getByRole("button", { name: "Previous document" }), { key: "Escape" });
  expect(screen.queryByRole("button", { name: "Previous document" })).toBeNull();
  fireEvent.keyDown(window, { key: "ArrowLeft" });
  expect(screen.getByText("Document 2 of 2")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Previous document" }));
  expect(screen.getByText("Document 1 of 2")).toBeTruthy();
  expect(await screen.findByText("Page 1 of 2")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Previous document" })).toBeNull();
});

it("restores the previous document trigger after a deck refresh while the prompt is open", () => {
  const dismiss = vi.fn();
  const renderSidebar = (showPrevious: boolean, previous = overview) => createElement("div", null,
    createElement("button", null, "Show previous document"),
    createElement(DataRoomSidebar, {
      roomName: "Investor room", sections: [], availableDecks: [previous, financials], selectedDeck: financials,
      showPrevious, onDismissPrevious: dismiss, onSelectDeck: vi.fn(), atDocumentEnd: false,
      embeddedDocument: false, open: false, onOpenChange: vi.fn(),
    }),
  );
  const { rerender } = render(renderSidebar(false));
  const trigger = screen.getByRole("button", { name: "Show previous document" });
  trigger.focus();
  rerender(renderSidebar(true));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Previous document" }));

  rerender(renderSidebar(true, { ...overview, title: "Updated company overview" }));
  fireEvent.keyDown(screen.getByRole("button", { name: "Previous document" }), { key: "Escape" });
  expect(dismiss).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(trigger);
});

it("opens only the selected folder even when the folder contains an unavailable document", () => {
  const missing = { id: "missing", data_room_id: "room", deck_id: "missing", folder_id: "finance", display_order: 0, added_at: "2026-01-01" };
  const sections = buildDataRoomSidebarSections(
    [missing, { ...missing, id: financials.id, deck_id: financials.id, deck: financials }],
    [{ id: "finance", name: "Finance" }],
  );
  const renderSidebar = (selectedDeck: Deck | null) => createElement(DataRoomSidebar, {
    roomName: "Investor room", sections, availableDecks: [financials], selectedDeck,
    showPrevious: false, onDismissPrevious: vi.fn(), onSelectDeck: vi.fn(), atDocumentEnd: false,
    embeddedDocument: false, open: true, onOpenChange: vi.fn(),
  });
  const { rerender } = render(renderSidebar(null));
  const folder = screen.getByText("Finance").closest("details");
  expect(folder?.open).toBe(false);
  rerender(renderSidebar(financials));
  expect(folder?.open).toBe(true);
});

it("offers explicit continuation for embedded Office files without a page count", () => {
  mountRoom([{ ...financials, file_type: "xlsx" }, overview]);
  expect(screen.queryByRole("navigation", { name: "Page navigation" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Next document" }));
  expect(screen.getByText("Page 1 of 2")).toBeTruthy();
});

it.each([false, true])("renders standalone viewer controls with page-only navigation (owner=%s)", async isOwner => {
  const onSummary = vi.fn();
  const onNotes = vi.fn();
  const viewer = createElement(StandaloneDocumentViewer, {
    deck: isOwner ? financials : overview,
    isOwner, exitTo: "/", exitLabel: "Leave", isSaved: false, isSaving: false,
    onSave: vi.fn(), onNotes, onSummary,
    onDownload: vi.fn().mockResolvedValue({ downloadUrl: "/test.pdf", filename: "test.pdf" }),
  });
  render(createElement(MemoryRouter, null, createElement(ThemeProvider, null, viewer)));
  await screen.findByText("Page 1 of 2");
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  expect(screen.getByText("Page 2 of 2")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Next document" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Browse documents" })).toBeNull();
  expect(screen.getByRole("button", { name: "Appearance" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "AI Summary" }));
  fireEvent.click(screen.getByRole("button", { name: "Notes" }));
  expect(onSummary).toHaveBeenCalledOnce();
  expect(onNotes).toHaveBeenCalledOnce();
});

it("follows system changes until a reader selects an explicit appearance", async () => {
  let change: ((event: { matches: boolean }) => void) | undefined;
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: (_type: string, listener: typeof change) => { change = listener; },
    removeEventListener: vi.fn(),
  }));
  mountRoom([overview]);
  expect(document.documentElement.dataset.theme).toBe("light");
  expect(screen.getByRole("button", { name: "Appearance" }).closest('[data-presentation-theme="dark"]')).toBeNull();
  act(() => change?.({ matches: true }));
  expect(document.documentElement.dataset.theme).toBe("dark");

  fireEvent.keyDown(screen.getByRole("button", { name: "Appearance" }), { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("menuitemradio", { name: "Light" }));
  expect(document.documentElement.dataset.theme).toBe("light");
  expect(localStorage.getItem("deckly-theme")).toBe("light");

  fireEvent.keyDown(screen.getByRole("button", { name: "Appearance" }), { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("menuitemradio", { name: "System" }));
  expect(document.documentElement.dataset.theme).toBe("dark");
});
