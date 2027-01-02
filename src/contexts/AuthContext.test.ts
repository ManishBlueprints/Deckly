// @vitest-environment jsdom
import * as Sentry from "@sentry/react";
import type { Session } from "@supabase/supabase-js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "./AuthContext";

const mocks = vi.hoisted(() => ({
  onAuthStateChange: vi.fn(),
  unsubscribe: vi.fn(),
  getProfile: vi.fn(),
  getBrandingSettings: vi.fn(),
}));

vi.mock("../services/supabase", () => ({ supabase: { auth: { onAuthStateChange: mocks.onAuthStateChange } } }));
vi.mock("../services/userService", () => ({ userService: { getProfile: mocks.getProfile } }));
vi.mock("../services/deckService", () => ({ deckService: { getBrandingSettings: mocks.getBrandingSettings } }));
vi.mock("../services/productAnalytics", () => ({ productAnalytics: { identifyWorkspace: vi.fn() } }));
vi.mock("../services/signupAnalytics", () => ({
  captureSignupCompleted: vi.fn(),
  consumePendingOAuthSignup: vi.fn(),
}));

afterEach(async () => {
  cleanup();
  await Sentry.close();
});

it("restores from the auth event and records session, profile, and branding spans", async () => {
  const captured = new Set<string>();
  Sentry.init({
    dsn: "https://test@example.invalid/1",
    defaultIntegrations: false,
    tracesSampleRate: 1,
    transport: () => ({
      send: async (envelope) => {
        for (const [header, payload] of envelope[1]) {
          if (header.type === "transaction" && typeof payload === "object" && "transaction" in payload) {
            if (typeof payload.transaction === "string") captured.add(payload.transaction);
            if ("spans" in payload && Array.isArray(payload.spans)) {
              for (const span of payload.spans) {
                if (typeof span.description === "string") captured.add(span.description);
              }
            }
          }
        }
        return { statusCode: 200 };
      },
      flush: async () => true,
    }),
  });
  mocks.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: mocks.unsubscribe } } });
  mocks.getProfile.mockResolvedValue({ full_name: "Test owner" });
  mocks.getBrandingSettings.mockResolvedValue({ room_name: "Test workspace" });

  function AuthStatus() {
    const { loading, profile } = useAuth();
    return loading ? "Restoring session" : profile?.full_name;
  }

  const view = render(createElement(QueryClientProvider, { client: new QueryClient() },
    createElement(AuthProvider, { children: createElement(AuthStatus) }),
  ));
  expect(screen.getByText("Restoring session")).toBeTruthy();

  const [onAuthStateChange] = mocks.onAuthStateChange.mock.lastCall!;
  const session = { user: { id: "test-owner", created_at: "2020-01-01" } } as Session;
  await act(async () => onAuthStateChange("INITIAL_SESSION", session));

  expect(await screen.findByText("Test owner")).toBeTruthy();
  await waitFor(() => expect(captured).toEqual(new Set([
    "auth.session_restore", "workspace.profile", "workspace.branding",
  ])));
  view.unmount();
  expect(mocks.unsubscribe).toHaveBeenCalledOnce();
});

it("clears cached account data when the authenticated user changes", async () => {
  mocks.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: mocks.unsubscribe } } });
  mocks.getProfile.mockResolvedValue({ id: "account-a", full_name: "Account A" });
  mocks.getBrandingSettings.mockResolvedValue(null);

  const client = new QueryClient();
  client.setQueryData(["data-rooms"], [{ id: "previous-account-room" }]);

  function AuthStatus() {
    const { loading, session } = useAuth();
    return loading ? "Restoring session" : session?.user.id ?? "signed-out";
  }

  const view = render(createElement(QueryClientProvider, { client },
    createElement(AuthProvider, { children: createElement(AuthStatus) }),
  ));
  try {
    const [onAuthStateChange] = mocks.onAuthStateChange.mock.lastCall!;
    await act(async () => onAuthStateChange("INITIAL_SESSION", {
      user: { id: "account-a", created_at: "2020-01-01" },
    } as Session));
    expect(client.getQueryData(["data-rooms"])).toEqual([{ id: "previous-account-room" }]);

    mocks.getProfile.mockResolvedValue({ id: "account-b", full_name: "Account B" });
    await act(async () => onAuthStateChange("SIGNED_IN", {
      user: { id: "account-b", created_at: "2021-01-01" },
    } as Session));

    expect(client.getQueryData(["data-rooms"])).toBeUndefined();
    expect(client.getQueryData(["profile", "account-a"])).toBeUndefined();
  } finally {
    view.unmount();
    client.clear();
  }
});

it("checks a perceived expiry once and keeps access while the server says the grant is active", async () => {
  vi.useFakeTimers({ now: new Date("2026-12-26T12:00:00Z") });
  const client = new QueryClient();
  const activeProfile = {
    id: "test-owner", tier: "FREE",
    premium_access: { tier: "RAISE", effective_tier: "RAISE", expires_at: "2026-12-26T11:59:00Z" },
  };
  mocks.getProfile.mockReset()
    .mockResolvedValueOnce(activeProfile)
    .mockResolvedValueOnce(activeProfile)
    .mockImplementation(() => new Promise(() => {}));
  mocks.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: mocks.unsubscribe } } });

  function Access() {
    return useAuth().profile?.tier;
  }

  const view = render(createElement(QueryClientProvider, { client },
    createElement(AuthProvider, { children: createElement(Access) }),
  ));
  try {
    const [onAuthStateChange] = mocks.onAuthStateChange.mock.lastCall!;
    await act(async () => onAuthStateChange("INITIAL_SESSION", { user: { id: "test-owner" } }));
    for (let index = 0; index < 4; index++) {
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    }
    expect(screen.getByText("RAISE")).toBeTruthy();
    expect(mocks.getProfile).toHaveBeenCalledTimes(2);
  } finally {
    view.unmount();
    client.clear();
    vi.useRealTimers();
  }
});
