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
