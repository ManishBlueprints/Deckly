// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { WorkspaceSkeleton } from "./WorkspaceSkeleton";

afterEach(cleanup);

it("announces one loading state and hides decorative placeholders and controls", () => {
  const { container } = render(createElement(WorkspaceSkeleton));

  expect(screen.getByRole("status").textContent).toContain("Loading your dashboard");
  expect(screen.getAllByRole("status")).toHaveLength(1);
  expect(screen.queryAllByRole("button")).toHaveLength(0);
  expect(container.querySelectorAll('[aria-hidden="true"]').length).toBeGreaterThan(0);
});

it("shows a slow-connection message with a working retry", () => {
  const onRetry = vi.fn();
  render(createElement(WorkspaceSkeleton, { slow: true, onRetry }));

  expect(screen.getByRole("status").textContent).toContain("Still connecting to your workspace");
  expect(screen.getAllByRole("status")).toHaveLength(1);

  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(onRetry).toHaveBeenCalledOnce();
});
