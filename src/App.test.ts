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

it("starts the deck request during profile loading and renders before branding for a returning user", async () => {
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

  expect(screen.getByRole("heading", { name: "Dashboard" })).toBeTruthy();
  expect(await screen.findByText("Dashboard content")).toBeTruthy();
  expect(mocks.getDecksWithAnalytics).toHaveBeenCalledTimes(1);
});

it("waits for branding before routing a legacy user whose onboarding depends on workspace identity", async () => {
  const auth = { session, loading: false, profile: { handle: "test-owner" } };
  mocks.useAuth.mockReturnValue({ ...auth, brandingLoading: true });

  const rerender = renderApp();
  expect(screen.queryByRole("heading", { name: "Dashboard" })).toBeNull();

  mocks.useAuth.mockReturnValue({ ...auth, branding: { room_name: "Test workspace" } });
  rerender();

  expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeTruthy();
  expect(window.location.pathname).toBe("/");
});
