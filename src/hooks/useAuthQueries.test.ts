// @vitest-environment jsdom
import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { useProfile } from "./useAuthQueries";

const mocks = vi.hoisted(() => ({ getProfile: vi.fn() }));
vi.mock("../services/userService", () => ({ userService: mocks }));
vi.mock("../services/deckService", () => ({ deckService: {} }));

it("picks up a new grant for an open workspace that had no grant", async () => {
  vi.useFakeTimers();
  focusManager.setFocused(true);
  const profile = { id: "user-1", tier: "FREE", premium_access: null };
  const granted = { ...profile, premium_access: { tier: "RAISE", effective_tier: "RAISE", expires_at: null } };
  mocks.getProfile.mockResolvedValueOnce(profile).mockResolvedValue(granted);
  const client = new QueryClient();
  const { result, unmount } = renderHook(() => useProfile("user-1"), {
    wrapper: ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children),
  });
  try {
    await act(async () => { await vi.advanceTimersByTimeAsync(5); });
    expect(result.current.data?.premium_access).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(60_005); });
    expect(result.current.data?.premium_access?.effective_tier).toBe("RAISE");
  } finally {
    unmount();
    client.clear();
    focusManager.setFocused(undefined);
    vi.useRealTimers();
  }
});
