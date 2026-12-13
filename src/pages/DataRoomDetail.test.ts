// @vitest-environment jsdom
import { createElement, type ReactNode } from "react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DataRoomDetail from "./DataRoomDetail";

const api = vi.hoisted(() => ({
  getDataRoomById: vi.fn(), getDocuments: vi.fn(), getDataRoomAnalyticsBundle: vi.fn(),
  getDataRoomDownloadAnalytics: vi.fn(),
}));
vi.mock("../services/dataRoomService", () => ({ dataRoomService: api }));
vi.mock("../services/analyticsService", () => ({ analyticsService: api }));
vi.mock("../services/productAnalytics", () => ({ productAnalytics: { capture: vi.fn() } }));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => ({ profile: { id: "owner" } }) }));
vi.mock("../hooks/useDataRoomFolders", () => ({ useDataRoomFolders: () => ({ folders: [], tags: [], actions: {} }) }));
vi.mock("../components/layout/WorkspaceShell", () => ({ WorkspaceShell: ({ children }: { children: ReactNode }) => children }));
vi.mock("../components/search/MetadataSearchMenu", () => ({ MetadataSearchMenu: () => null }));
vi.mock("../components/dashboard/DocumentPicker", () => ({ DocumentPicker: () => null }));
vi.mock("../components/data-room/DataRoomFolderModal", () => ({ DataRoomFolderModal: () => null }));
vi.mock("../components/data-room/DataRoomTagsModal", () => ({ DataRoomTagsModal: () => null }));

const bundle = {
  analytics: { totalVisitors: 1, perDeck: [] }, documentStats: [], locations: { countries: [], cities: [] },
  visitorSignals: [{ visitorId: "first", viewerEmail: "first@example.invalid", signals: [], totalVisits: 1, totalTime: 12, distinctDays: 1 }],
  nextVisitorCursor: "first",
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  api.getDataRoomById.mockResolvedValue({ id: "a", user_id: "owner", name: "Room A" });
  api.getDocuments.mockResolvedValue([]);
  api.getDataRoomAnalyticsBundle.mockResolvedValue(bundle);
  api.getDataRoomDownloadAnalytics.mockResolvedValue({
    total_downloads: 2, unique_downloaders: 1, documents: [], downloaders: [
      { visitor_id: "first", viewer_email: "first@example.invalid", total_downloads: 2 },
    ],
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks(); });

async function openAnalytics() {
  render(createElement(QueryClientProvider, { client: new QueryClient() },
    createElement(MemoryRouter, { initialEntries: ["/rooms/a"] },
      createElement(Link, { to: "/rooms/b" }, "Room B"),
      createElement(Routes, null, createElement(Route, { path: "/rooms/:roomId", element: createElement(DataRoomDetail) })),
    )));
  fireEvent.click(await screen.findByRole("button", { name: "Analytics" }));
}

it("removes the previous room's visitor pagination when the next room fails to load", async () => {
  await openAnalytics();
  await screen.findByRole("button", { name: "Load more viewers" });
  api.getDataRoomById.mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(screen.getByText("Room B"));
  await screen.findByText(/Could not load this room/);
  expect(screen.queryByText("Load more viewers")).toBeNull();
  expect(screen.queryByText("first@example.invalid")).toBeNull();
  expect(api.getDataRoomAnalyticsBundle).toHaveBeenCalledTimes(1);
});

it("retries visits independently without presenting failure as zero activity", async () => {
  api.getDataRoomAnalyticsBundle.mockRejectedValueOnce(new Error("offline"));
  await openAnalytics();
  const retry = await screen.findByRole("button", { name: "Retry visits" });
  expect(screen.queryByText("Total Views")).toBeNull();
  expect(screen.queryByText(/No visitor activity/)).toBeNull();
  expect(screen.getByText("2 downloads")).toBeTruthy();
  fireEvent.click(retry);
  await screen.findByText("Unique Visitors");
  expect(api.getDataRoomAnalyticsBundle).toHaveBeenCalledTimes(2);
  expect(api.getDataRoomDownloadAnalytics).toHaveBeenCalledTimes(1);
});

it("keeps visits visible while downloads are unavailable", async () => {
  api.getDataRoomDownloadAnalytics.mockRejectedValueOnce(new Error("offline"));
  await openAnalytics();
  const retry = await screen.findByRole("button", { name: "Retry downloads" });
  expect(screen.getByText("Unique Visitors")).toBeTruthy();
  expect(screen.queryByText(/No download activity/)).toBeNull();
  fireEvent.click(retry);
  await screen.findByText("2 downloads");
  expect(api.getDataRoomAnalyticsBundle).toHaveBeenCalledTimes(1);
});
