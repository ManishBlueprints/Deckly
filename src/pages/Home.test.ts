// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DeckWithAnalytics } from "../types";
import Home from "./Home";

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn(),
  hasCompletedTour: vi.fn(() => true),
  markTourComplete: vi.fn(),
  resetTours: vi.fn(),
  getDecksWithAnalytics: vi.fn(),
  getUserTotalStats: vi.fn(),
  getDailyMetrics: vi.fn(),
}));

vi.mock("../contexts/AuthContext", () => ({
  useAuth: mocks.useAuth,
}));
vi.mock("../contexts/TourContext", () => ({
  useTourState: () => ({
    hasCompletedTour: mocks.hasCompletedTour,
    markTourComplete: mocks.markTourComplete,
    resetTours: mocks.resetTours,
  }),
}));
vi.mock("../services/deckService", () => ({
  deckService: { getDecksWithAnalytics: mocks.getDecksWithAnalytics },
}));
vi.mock("../services/analyticsService", () => ({
  analyticsService: {
    getUserTotalStats: mocks.getUserTotalStats,
    getDailyMetrics: mocks.getDailyMetrics,
  },
}));
vi.mock("../services/dataRoomService", () => ({
  dataRoomService: { getDataRooms: vi.fn() },
}));
vi.mock("../services/organizerService", () => ({
  organizerService: {
    getSavedDecksOrganized: vi.fn(),
    getFolders: vi.fn(),
    getTags: vi.fn(),
  },
}));
vi.mock("../services/dataRoomLibraryService", () => ({
  dataRoomLibraryService: { getSavedRooms: vi.fn() },
}));
vi.mock("../components/tours/JoyrideWrapper", () => ({
  JoyrideWrapper: () => null,
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const stats = { totalViews: 120, totalTimeSeconds: 300, totalSaves: 5, deckCount: 2 };
const daily = {
  labels: ["Mon"],
  visits: [3],
  timeSpent: [60],
  bookmarks: [1],
};

const deck = {
  id: "deck-1",
  title: "Series A Narrative",
  slug: "series-a-narrative",
  file_url: "https://example.invalid/deck.pdf",
  status: "PROCESSED",
  user_id: "user-1",
  display_order: 0,
  created_at: "2026-08-18T09:15:00+05:30",
  updated_at: "2026-08-20T09:15:00+05:30",
  pages: [],
  active_link_count: 1,
  total_views: 120,
  save_count: 5,
  avg_attention_seconds: 150,
  tags: [],
} as unknown as DeckWithAnalytics;

function renderHome() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const view = render(
    createElement(
      QueryClientProvider,
      { client },
      createElement(MemoryRouter, null, createElement(Home)),
    ),
  );
  return { ...view, client };
}

beforeEach(() => {
  mocks.useAuth.mockReturnValue({
    session: { user: { id: "user-1" } },
    profile: { id: "user-1", full_name: "Test Founder", tutorial_state: { onboarding_completed: true } },
  });
  mocks.getDecksWithAnalytics.mockReset();
  mocks.getUserTotalStats.mockReset();
  mocks.getDailyMetrics.mockReset();
});

afterEach(cleanup);

it("starts analytics while decks are pending and waits to confirm an empty workspace", async () => {
  const decks = deferred<DeckWithAnalytics[]>();
  const totals = deferred<typeof stats>();
  const dailyMetrics = deferred<typeof daily>();
  mocks.getDecksWithAnalytics.mockReturnValue(decks.promise);
  mocks.getUserTotalStats.mockReturnValue(totals.promise);
  mocks.getDailyMetrics.mockReturnValue(dailyMetrics.promise);

  renderHome();

  await waitFor(() => expect(mocks.getDecksWithAnalytics).toHaveBeenCalledWith("user-1"));
  await waitFor(() => expect(mocks.getUserTotalStats).toHaveBeenCalledWith("user-1", undefined));
  await waitFor(() => expect(mocks.getDailyMetrics).toHaveBeenCalledWith("user-1", undefined));
  expect(screen.queryByText(/Upload First Deck/i)).toBeNull();
  expect(screen.queryByText(/reached 0 views/i)).toBeNull();
  expect(screen.getByText("Loading portfolio stats")).toBeTruthy();

  decks.resolve([]);
  expect(await screen.findByText(/Upload First Deck/i)).toBeTruthy();
});

it("keeps analytics usable when the deck list fails and retries only that query", async () => {
  mocks.getDecksWithAnalytics
    .mockRejectedValueOnce(new Error("Deck list unavailable"))
    .mockResolvedValueOnce([deck]);
  mocks.getUserTotalStats.mockResolvedValue(stats);
  mocks.getDailyMetrics.mockResolvedValue(daily);

  renderHome();

  expect(await screen.findByText("Couldn't load active decks")).toBeTruthy();
  expect(screen.getByText("Deck list unavailable")).toBeTruthy();
  expect(screen.queryByText(/Upload First Deck/i)).toBeNull();
  expect(screen.queryByText("No active decks yet")).toBeNull();
  expect(await screen.findByText("Mon")).toBeTruthy();
  expect(screen.getAllByText(/120/).length).toBeGreaterThan(0);

  fireEvent.click(screen.getByRole("button", { name: "Retry" }));

  await waitFor(() => expect(mocks.getDecksWithAnalytics).toHaveBeenCalledTimes(2));
  expect(await screen.findByText("Series A Narrative")).toBeTruthy();
  expect(mocks.getUserTotalStats).toHaveBeenCalledTimes(1);
  expect(mocks.getDailyMetrics).toHaveBeenCalledTimes(1);
});

it("shows totals errors instead of zero values while the chart still works", async () => {
  mocks.getDecksWithAnalytics.mockResolvedValue([deck]);
  mocks.getUserTotalStats.mockRejectedValue(new Error("Totals unavailable"));
  mocks.getDailyMetrics.mockResolvedValue(daily);

  renderHome();

  expect(await screen.findByText("Couldn't load portfolio totals.")).toBeTruthy();
  expect(screen.getByText("Failed to load portfolio stats.")).toBeTruthy();
  expect(screen.queryByText(/reached 0 views/i)).toBeNull();
  expect(screen.queryByText("0m")).toBeNull();
  expect(await screen.findByText("Mon")).toBeTruthy();
  expect(screen.queryByText("Couldn't load chart data.")).toBeNull();
});

it("retains previously loaded totals when a refetch fails", async () => {
  mocks.getDecksWithAnalytics.mockResolvedValue([deck]);
  mocks.getUserTotalStats
    .mockResolvedValueOnce(stats)
    .mockRejectedValueOnce(new Error("Refetch failed"));
  mocks.getDailyMetrics.mockResolvedValue(daily);

  const { client } = renderHome();

  expect(await screen.findByText(/120 views/)).toBeTruthy();
  await act(async () => {
    await client.invalidateQueries({ queryKey: ["user-total-stats", "user-1"] });
  });

  expect(mocks.getUserTotalStats).toHaveBeenCalledTimes(2);
  expect(screen.getByText(/120 views/)).toBeTruthy();
  expect(screen.queryByText("Failed to load portfolio stats.")).toBeNull();
});

it("shows a chart error with retry while totals and decks remain usable", async () => {
  mocks.getDecksWithAnalytics.mockResolvedValue([deck]);
  mocks.getUserTotalStats.mockResolvedValue(stats);
  mocks.getDailyMetrics.mockRejectedValue(new Error("Daily metrics unavailable"));

  renderHome();

  expect(await screen.findByText("Couldn't load chart data.")).toBeTruthy();
  expect(screen.getByText("Total Visits")).toBeTruthy();
  expect(screen.getByText("Series A Narrative")).toBeTruthy();
  expect(screen.getByText(/reached/)).toBeTruthy();

  const retryButtons = screen.getAllByRole("button", { name: "Retry" });
  expect(retryButtons).toHaveLength(1);
  fireEvent.click(retryButtons[0]);
  await waitFor(() => expect(mocks.getDailyMetrics).toHaveBeenCalledTimes(2));
  expect(mocks.getUserTotalStats).toHaveBeenCalledTimes(1);
  expect(mocks.getDecksWithAnalytics).toHaveBeenCalledTimes(1);
});
