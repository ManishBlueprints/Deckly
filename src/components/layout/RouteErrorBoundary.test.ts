// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement, lazy } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { RouteErrorBoundary } from "./RouteErrorBoundary";

afterEach(cleanup);

it("offers a reload after a lazy route fails and recovers on navigation", async () => {
  const FailedPage = lazy(async () => {
    throw new TypeError("Failed to fetch dynamically imported module");
  });
  const onCaughtError = vi.fn();
  const loadingFallback = createElement("p", null, "Loading");

  const view = render(
    createElement(
      RouteErrorBoundary,
      { navigationKey: "first", loadingFallback, children: createElement(FailedPage) },
    ),
    { onCaughtError },
  );

  expect(screen.getByText("Loading")).toBeTruthy();
  expect(await screen.findByRole("button", { name: "Reload page" })).toBeTruthy();
  expect(onCaughtError).toHaveBeenCalledWith(expect.any(TypeError), expect.anything());

  view.rerender(
    createElement(RouteErrorBoundary, {
      navigationKey: "second",
      loadingFallback,
      children: createElement("h1", null, "Another page"),
    }),
  );

  expect(screen.getByRole("heading", { name: "Another page" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Reload page" })).toBeNull();
});
