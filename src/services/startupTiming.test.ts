import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  startInactiveSpan: vi.fn(() => ({ end: vi.fn(), setStatus: vi.fn() })),
}));

vi.mock("@sentry/react", () => ({
  startInactiveSpan: mocks.startInactiveSpan,
}));

import { recordStartupMilestone } from "./startupTiming";

beforeEach(() => {
  mocks.startInactiveSpan.mockClear();
});

it("records each milestone label once per page entry", () => {
  recordStartupMilestone("dashboard.shell");
  recordStartupMilestone("dashboard.shell");

  expect(mocks.startInactiveSpan).toHaveBeenCalledTimes(1);
  expect(mocks.startInactiveSpan).toHaveBeenCalledWith(
    expect.objectContaining({
      op: "app.startup.milestone",
      name: "dashboard.shell",
    }),
  );
  expect(mocks.startInactiveSpan.mock.results[0]?.value.end).toHaveBeenCalled();
});
