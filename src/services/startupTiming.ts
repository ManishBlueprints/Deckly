import { useEffect } from "react";
import * as Sentry from "@sentry/react";

export type StartupMilestoneName =
  | "dashboard.shell"
  | "dashboard.deck_list"
  | "dashboard.empty_state"
  | "dashboard.chart";

const entryTime =
  typeof performance !== "undefined" && typeof performance.timeOrigin === "number"
    ? new Date(performance.timeOrigin)
    : new Date();

const recordedMilestones = new Set<StartupMilestoneName>();

export function recordStartupMilestone(name: StartupMilestoneName): void {
  if (recordedMilestones.has(name)) return;
  recordedMilestones.add(name);

  // Milestone labels are intentionally fixed so no account IDs or deck titles can leak.
  const span = Sentry.startInactiveSpan({
    op: "app.startup.milestone",
    name,
    startTime: entryTime,
  });
  span.end();
}

export function useStartupMilestone(name: StartupMilestoneName, enabled = true): void {
  useEffect(() => {
    if (enabled) recordStartupMilestone(name);
  }, [enabled, name]);
}

export async function timeStartupStage<T>(name: string, run: () => Promise<T>): Promise<T> {
  // Concurrent stages should share the page trace without becoming children of one another.
  const span = Sentry.startInactiveSpan({ op: "app.startup", name });
  try {
    return await run();
  } catch (error) {
    span.setStatus({ code: 2, message: "internal_error" });
    throw error;
  } finally {
    span.end();
  }
}
