// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "./App";

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn(),
  getDecksWithAnalytics: vi.fn(),
}));

vi.mock("./contexts/AuthContext", () => ({
  useAuth: mocks.useAuth,
  AuthProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./contexts/ThemeContext", () => ({
  ThemeProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./contexts/TourContext", () => ({
  TourProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./components/ui/app-toaster", () => ({ AppToaster: () => null }));
vi.mock("./services/deckService", () => ({
  deckService: { getDecksWithAnalytics: mocks.getDecksWithAnalytics },
}));
vi.mock("./components/layout/WorkspaceShell", () => ({
  WorkspaceShell: ({ title, children }: { title: string; children: ReactNode }) =>
    createElement("main", null, createElement("h1", null, title), children),
}));
vi.mock("./pages/Home", () => ({ default: () => "Dashboard content" }));
vi.mock("./pages/Login", () => ({ default: () => "Sign in form" }));
vi.mock("./pages/Profile", () => ({ default: () => "Profile content" }));

const session = { user: { id: "test-owner" } };

function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const app = () => createElement(QueryClientProvider, { client: queryClient }, createElement(App));
  const view = render(app());
  return () => view.rerender(app());
}

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  mocks.getDecksWithAnalytics.mockReset().mockResolvedValue([]);
});

afterEach(cleanup);

it.each(["/", "/login"])("loads decks early and renders before branding for a returning user entering at %s", async (entryPath) => {
  window.history.replaceState(null, "", entryPath);
  const auth = { session, loading: false, brandingLoading: true };
  mocks.useAuth.mockReturnValue({ ...auth, profileLoading: true });

  const rerender = renderApp();

  await waitFor(() => expect(mocks.getDecksWithAnalytics).toHaveBeenCalledWith("test-owner"));
  expect(screen.queryByRole("heading", { name: "Dashboard" })).toBeNull();

  mocks.useAuth.mockReturnValue({
    ...auth,
    profile: { tutorial_state: { onboarding_completed: true } },
  });
  rerender();

  expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeTruthy();
  expect(await screen.findByText("Dashboard content")).toBeTruthy();
  expect(window.location.pathname).toBe("/");
  expect(mocks.getDecksWithAnalytics).toHaveBeenCalledTimes(1);
});

it.each(["/", "/login"])("waits for branding when onboarding depends on workspace identity at %s", async (entryPath) => {
  window.history.replaceState(null, "", entryPath);
  const auth = { session, loading: false, profile: { handle: "test-owner" } };
  mocks.useAuth.mockReturnValue({ ...auth, brandingLoading: true });

  const rerender = renderApp();
  expect(screen.queryByRole("heading", { name: "Dashboard" })).toBeNull();

  mocks.useAuth.mockReturnValue({ ...auth, branding: { room_name: "Test workspace" } });
  rerender();

  expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeTruthy();
  expect(window.location.pathname).toBe("/");
});

it("keeps signed-out visitors on the sign-in form without fetching decks", async () => {
  window.history.replaceState(null, "", "/login");
  mocks.useAuth.mockReturnValue({ session: null, loading: false });

  renderApp();

  expect(await screen.findByText("Sign in form")).toBeTruthy();
  expect(window.location.pathname).toBe("/login");
  expect(mocks.getDecksWithAnalytics).not.toHaveBeenCalled();
});

it("sends signed-in visitors with incomplete onboarding to their next step", async () => {
  window.history.replaceState(null, "", "/login");
  mocks.useAuth.mockReturnValue({
    session,
    loading: false,
    profile: { tutorial_state: { workspace_setup_completed: true } },
  });

  renderApp();

  expect(await screen.findByText("Profile content")).toBeTruthy();
  expect(window.location.pathname + window.location.search).toBe("/profile?onboarding=about-you");
});
