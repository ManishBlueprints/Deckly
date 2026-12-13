// @vitest-environment jsdom
import { createElement, type ReactNode } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DeckAnalytics from "./DeckAnalytics";

const mocks = vi.hoisted(() => ({
  capture: vi.fn(),
  useDeck: vi.fn(),
  useDeckStats: vi.fn(),
  useDeckLinkStats: vi.fn(),
}));

vi.mock("../services/productAnalytics", () => ({ productAnalytics: { capture: mocks.capture } }));
vi.mock("../contexts/AuthContext", () => ({
  useAuth: () => ({ session: { user: { id: "owner" } }, profile: { tier: "RAISE" } }),
}));
vi.mock("../components/layout/WorkspaceShell", () => ({
  WorkspaceShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ deckId: "deck" }),
}));
vi.mock("../hooks/useDecks", () => ({ useDeck: mocks.useDeck }));
vi.mock("../hooks/useTierEntitlements", () => ({
  useTierFeatureAccess: () => ({ access: { state: "available" } }),
}));
vi.mock("../hooks/useDeckAnalyticsData", () => ({
  useDeckStats: mocks.useDeckStats,
  useDeckLinkStats: mocks.useDeckLinkStats,
  useDeckBookmarks: () => ({}),
  useVisitorSignals: () => ({}),
  useUniqueVisitorCount: () => ({}),
  useDeckLocations: () => ({}),
  useDeckDownloadAnalytics: () => ({}),
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.useDeck.mockReturnValue({ data: { user_id: "owner", title: "Deck" }, isLoading: false });
  mocks.useDeckStats.mockReturnValue({ isLoading: false });
  mocks.useDeckLinkStats.mockReturnValue({ isSuccess: true });
});
afterEach(cleanup);

it("waits for page stats even when link analytics finish first", () => {
  mocks.useDeckStats.mockReturnValue({ isLoading: true });
  const view = render(createElement(DeckAnalytics));
  expect(screen.getByText("Loading analytics…")).toBeTruthy();
  expect(mocks.capture.mock.calls.map(([event]) => event)).not.toContain("creator_analytics_loaded");

  mocks.useDeckStats.mockReturnValue({ isLoading: false, data: [] });
  view.rerender(createElement(DeckAnalytics));
  expect(mocks.capture).toHaveBeenCalledWith("creator_analytics_loaded", expect.objectContaining({ deck_id: "deck" }));
});

it("records a failed initial deck request without a loaded deck", () => {
  mocks.useDeck.mockReturnValue({ isLoading: false, error: new Error("Connection reset") });
  render(createElement(DeckAnalytics));
  expect(mocks.capture).toHaveBeenCalledWith("creator_analytics_failed", expect.objectContaining({
    deck_id: "deck", failure_code: "deck_load_failed",
  }));
});

it.each([
  { code: "PGRST116", message: "Expected one row" },
  { code: "42501", message: "Rejected" },
  { status: 403, message: "Rejected" },
  { message: "Access denied" },
])("excludes access restrictions from analytics failures (%j)", error => {
  mocks.useDeck.mockReturnValue({ isLoading: false, error });
  render(createElement(DeckAnalytics));
  expect(screen.getByText("Access Restricted")).toBeTruthy();
  expect(mocks.capture.mock.calls.map(([event]) => event)).not.toContain("creator_analytics_failed");
});
