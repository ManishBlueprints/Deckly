// @vitest-environment jsdom
import type { Session } from "@supabase/supabase-js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "../contexts/AuthContext";
import DataRoomsPage from "./DataRoomsPage";

const mocks = vi.hoisted(() => ({
  onAuthStateChange: vi.fn(),
  getDataRooms: vi.fn(),
}));
vi.mock("../services/supabase", () => ({ supabase: { auth: { onAuthStateChange: mocks.onAuthStateChange } } }));
vi.mock("../services/userService", () => ({
  userService: { getProfile: async (id: string) => ({ id, tier: "FREE" }) },
}));
vi.mock("../services/deckService", () => ({
  deckService: { getBrandingSettings: async () => null },
}));
vi.mock("../services/dataRoomService", () => ({
  dataRoomService: {
    getDataRooms: mocks.getDataRooms,
    getDocumentSearchSummariesForRooms: async () => ({}),
    getBatchDataRoomAnalytics: async () => new Map(),
  },
}));
vi.mock("../hooks/useTierEntitlements", () => ({ useMyEntitlements: () => ({ isLoading: false }) }));
vi.mock("../services/productAnalytics", () => ({ productAnalytics: { identifyWorkspace: vi.fn() } }));
vi.mock("../services/signupAnalytics", () => ({
  captureSignupCompleted: vi.fn(),
  consumePendingOAuthSignup: vi.fn(),
}));
vi.mock("../components/layout/WorkspaceShell", () => ({
  WorkspaceShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../components/tours/DataRoomTour", () => ({ DataRoomTour: () => null }));
vi.mock("../components/search/MetadataSearchMenu", () => ({ MetadataSearchMenu: () => null }));

afterEach(cleanup);

function SignedInRooms() {
  return useAuth().session ? createElement(DataRoomsPage) : null;
}

it("removes the old account’s rooms and fetches the new account’s rooms without remounting", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const accountA = { user: { id: "account-a" } } as Session;
  const accountB = { user: { id: "account-b" } } as Session;
  const room = (name: string, userId: string) => ({
    name, id: `${userId}-room`, slug: "room", user_id: userId, created_at: "2026-12-27T00:00:00Z",
  });
  let finishAccountB!: (rooms: ReturnType<typeof room>[]) => void;
  const accountBResponse = new Promise<ReturnType<typeof room>[]>((resolve) => { finishAccountB = resolve; });
  mocks.getDataRooms.mockResolvedValueOnce([room("Account A private room", "account-a")])
    .mockReturnValueOnce(accountBResponse);
  mocks.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });

  const view = render(createElement(QueryClientProvider, { client },
    createElement(AuthProvider, { children: createElement(MemoryRouter, null, createElement(SignedInRooms)) }),
  ));
  try {
    const [onAuthStateChange] = mocks.onAuthStateChange.mock.lastCall!;
    await act(async () => onAuthStateChange("INITIAL_SESSION", accountA));
    await screen.findByText("Account A private room");
    const heading = screen.getByRole("heading", { name: "Rooms", level: 1 });

    await act(async () => onAuthStateChange("SIGNED_IN", accountB));
    expect(screen.getByRole("heading", { name: "Rooms", level: 1 })).toBe(heading);
    expect(screen.queryByText("Account A private room")).toBeNull();
    await waitFor(() => expect(mocks.getDataRooms).toHaveBeenCalledTimes(2));

    finishAccountB([room("Account B private room", "account-b")]);
    expect(await screen.findByText("Account B private room")).toBeTruthy();
  } finally {
    view.unmount();
    client.clear();
  }
});
